import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { lookup as dnsLookup } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerTimestamp } from '~~/server/utils/serverTime'
import { detectImageFormat, imageFormatToMimeType } from '~~/server/utils/imageSecurity'
import { isHostnameAllowed, isPortAllowed, parseAllowedHosts } from '~~/server/utils/imageProxyPolicy'
import { publicAddress } from '~~/server/utils/music-source-plugins/network'
import { getPlatformDisplayName } from '~~/app/utils/platforms'
import {
  yearReviewCardEnUS,
  yearReviewCardZhCN,
  type YearReviewCardText
} from '~~/app/utils/locale/year-review-card'
import type { PersonalYearReview, SystemYearReview } from '~~/types/year-review'
import { createKeyedTtlCache } from './cache'

/** 卡片尺寸：竖长图（朋友圈 / 聊天）与 3:4 版 */
export const CARD_SIZES = {
  tall: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1440 }
} as const

export type CardSizeKey = keyof typeof CARD_SIZES
export type CardLocale = 'zh-CN' | 'en-US'

/** 封面拉取上限：单张 4 MB、最多 4 张（横向排满 1080 宽），整体预算 8 秒 */
const COVER_MAX_BYTES = 4 * 1024 * 1024
const COVER_MAX_COUNT = 4
const COVER_BUDGET_MS = 8000
const COVER_TIMEOUT_MS = 6000
const COVER_MAX_REDIRECTS = 3

const ALLOWED_IMAGE_HOSTS = parseAllowedHosts(process.env.IMAGE_PROXY_ALLOWED_HOSTS)

// 渲染结果按 shareId:size:locale 缓存，避免微信反复抓取时重复渲染
const cardCache = createKeyedTtlCache<Buffer>(10 * 60 * 1000, 60)

let sharpPromise: Promise<any> | null = null

/** 动态加载 sharp；缺失时给明确错误 */
const loadSharp = async (): Promise<any> => {
  if (!sharpPromise) {
    sharpPromise = (async () => {
      const imported: any = await import('sharp')
      return imported?.default || imported
    })().catch(() => {
      sharpPromise = null
      throw createApiError(
        500,
        SERVER_ERROR_CODES.YEAR_REVIEW_CARD_RENDER_FAILED,
        '服务端图片处理组件不可用'
      )
    })
  }
  return sharpPromise
}

const escapeXml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

/** 文本按视觉宽度折行：CJK 记 1，其余记 0.55 */
const wrapText = (text: string, maxUnits: number, maxLines: number): string[] => {
  const lines: string[] = []
  let current = ''
  let units = 0
  for (const char of String(text || '')) {
    const width = /[\u2e80-\u9fff\uff00-\uffef]/.test(char) ? 1 : 0.55
    if (units + width > maxUnits && current) {
      lines.push(current)
      if (lines.length >= maxLines) return lines
      current = ''
      units = 0
    }
    current += char
    units += width
  }
  if (current) lines.push(current)
  return lines
}

// ── 封面拉取：与站内图片代理（server/api/proxy/image.get.ts）同一套 SSRF 防护 ──

const isBlockedAddress = (address: string) => !publicAddress(address)

/** 逐跳校验：协议、内嵌凭据、端口、域名白名单、本机与内网地址（含 DNS 预解析） */
const validateCoverUrl = async (url: URL): Promise<boolean> => {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  if (url.username || url.password) return false
  if (!isPortAllowed(url.port)) return false
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!hostname || !isHostnameAllowed(hostname, ALLOWED_IMAGE_HOSTS)) return false
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return false
  if (isIP(hostname)) return !isBlockedAddress(hostname)
  try {
    const addresses = await lookup(hostname, { all: true })
    return addresses.length > 0 && addresses.every((item) => !isBlockedAddress(item.address))
  } catch {
    return false
  }
}

// 连接时复核 DNS，确保实际连接的 IP 与校验过的 IP 一致，关闭 DNS 重绑定窗口
const secureLookup = (hostname: string, options: any, callback: (...args: any[]) => void) => {
  dnsLookup(hostname, options, (error, address, family) => {
    if (error) {
      callback(error)
      return
    }
    const resolved = Array.isArray(address) ? address : [{ address, family }]
    for (const item of resolved) {
      if (isBlockedAddress(item.address)) {
        callback(new Error('该域名解析到内网地址，不允许拉取'))
        return
      }
    }
    callback(null, address, family)
  })
}

/** 单次请求，不自动跟随重定向 */
const requestOnce = (targetUrl: string, timeoutMs: number) =>
  new Promise<http.IncomingMessage>((resolve, reject) => {
    const url = new URL(targetUrl)
    const client = url.protocol === 'https:' ? https : http
    const request = client.request(
      targetUrl,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VoiceHubCard/1.0)', Accept: 'image/*' },
        lookup: secureLookup
      },
      (response) => resolve(response)
    )
    request.on('error', reject)
    request.setTimeout(timeoutMs, () => request.destroy(new Error('封面请求超时')))
    request.end()
  })

interface CoverImage {
  buffer: Buffer
  mime: string
}

const fetchCover = async (url: string, deadline: number): Promise<CoverImage | null> => {
  try {
    let current = url
    for (let hop = 0; hop <= COVER_MAX_REDIRECTS; hop++) {
      const remaining = deadline - getServerTimestamp()
      if (remaining <= 0) return null
      // 重定向的下一跳回到循环顶部重新校验，避免自动跟随绕过白名单
      if (!(await validateCoverUrl(new URL(current)))) return null

      const response = await requestOnce(current, Math.min(COVER_TIMEOUT_MS, remaining))
      const status = response.statusCode || 0

      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy()
        if (hop === COVER_MAX_REDIRECTS) return null
        current = new URL(response.headers.location, current).toString()
        continue
      }
      if (status !== 200) {
        response.destroy()
        return null
      }
      if (Number(response.headers['content-length'] || 0) > COVER_MAX_BYTES) {
        response.destroy()
        return null
      }

      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of response) {
        size += chunk.length
        if (size > COVER_MAX_BYTES) {
          response.destroy()
          return null
        }
        chunks.push(Buffer.from(chunk))
      }

      // 只按魔数放行栅格图，SVG 与 HTML 一律拒绝；MIME 取自实测格式而非固定 jpeg
      const buffer = Buffer.concat(chunks)
      const format = detectImageFormat(buffer)
      return format ? { buffer, mime: imageFormatToMimeType(format) } : null
    }
    return null
  } catch {
    return null
  }
}

/** 拉取前若干张封面；超预算或失败时降级为占位色块 */
const loadCovers = async (urls: readonly (string | null)[]): Promise<(CoverImage | null)[]> => {
  const deadline = getServerTimestamp() + COVER_BUDGET_MS
  const targets = urls.slice(0, COVER_MAX_COUNT)
  return Promise.all(
    targets.map(async (url) => {
      if (!url || getServerTimestamp() >= deadline) return null
      return fetchCover(url, deadline)
    })
  )
}

const collectCoverUrls = (
  payload: PersonalYearReview | SystemYearReview,
  scope: 'USER' | 'SYSTEM'
): (string | null)[] => {
  if (scope === 'USER') {
    const personal = payload as PersonalYearReview
    return [
      ...personal.topSongs.slice(0, 2).map((song) => song.cover),
      ...personal.topArtists.slice(0, 2).map((artist) => artist.cover)
    ]
  }
  return (payload as SystemYearReview).topSongs.slice(0, COVER_MAX_COUNT).map((song) => song.cover)
}

// 服务端渲染需要本机 CJK 字体；按常见发行版字体名与项目自带回退字体排列
const FONT_STACK =
  "'Noto Sans CJK SC','Noto Sans SC','Source Han Sans SC','WenQuanYi Zen Hei','WenQuanYi Micro Hei','Droid Sans Fallback',sans-serif"

interface CardRow {
  label: string
  value: string
}

const personalRows = (
  d: PersonalYearReview,
  text: YearReviewCardText,
  locale: CardLocale
): CardRow[] => {
  const rows: CardRow[] = [
    { label: text.played, value: `${d.totals.played}` },
    { label: text.votesCast, value: `${d.totals.votes}` },
    { label: text.likesReceived, value: `${d.totals.likesReceived}` },
    { label: text.activeDays, value: `${d.activity.days}` },
    { label: text.longestStreak, value: `${d.activity.streak}` }
  ]
  if (d.topArtists[0]) rows.push({ label: text.topArtist, value: d.topArtists[0].name })
  if (d.platforms[0]) {
    rows.push({
      label: text.topPlatform,
      value: `${getPlatformDisplayName(d.platforms[0].key, null, locale)} ${d.platforms[0].percent}%`
    })
  }
  return rows
}

const systemRows = (d: SystemYearReview, text: YearReviewCardText): CardRow[] => [
  { label: text.played, value: `${d.songs.played}` },
  { label: text.playedRate, value: `${d.songs.playedRate}%` },
  { label: text.newUsers, value: `${d.users.newUsers}` },
  { label: text.activeUsers, value: `${d.users.activeUsers}` },
  { label: text.totalVotes, value: `${d.votes.total}` },
  { label: text.communityPosts, value: `${d.community.posts}` }
]

// ── 版式：自上而下按基线累加，放不下就等比收紧，仍放不下则去掉封面带 ──

const PAD = 96
const ASCENT = 0.75
const DESCENT = 0.12
const EYEBROW_BASE = 150
const TITLE_FIRST_BASE = 260
const TITLE_STEP = 88
const TITLE_SIZE = 76
const WHO_SIZE = 44
const LABEL_SIZE = 44
const ARTIST_SIZE = 42
const ROW_TEXT_SIZE = 44
const FOOTER_SIZE = 34
const FOOTER_RESERVE = 96
const ROWS_GAP_BOTTOM = 56
const GAP_TITLE_CONTENT = 24
const GAP_LABEL_HEADLINE = 24
const GAP_HEADLINE_ARTIST = 28
const GAP_ARTIST_BLOCK = 32
const GAP_COVER_ROWS = 48
const COVER_GAP = 24
const MIN_SCALE = 0.5
const SCALE_STEP = 0.05

/** 标题区下沿：最后一行标题基线再往下 108 放昵称行 */
const titleZoneBottom = (titleLines: number) =>
  TITLE_FIRST_BASE + (titleLines - 1) * TITLE_STEP + 108

interface CardLayout {
  rowHeight: number
  rowsTop: number
  coverSize: number
  coverTop: number | null
  artistBase: number
  headlineBase: number
  headlineLabelBase: number
  headlineSize: number
  footerBase: number
}

const tryLayout = (
  width: number,
  height: number,
  rowCount: number,
  titleLines: number,
  scale: number,
  withCovers: boolean
): CardLayout | null => {
  const rowHeight = Math.round(96 * scale)
  const headlineSize = Math.round(200 * scale)
  const usableWidth = width - PAD * 2
  const maxCoverSize = Math.floor((usableWidth - COVER_GAP * (COVER_MAX_COUNT - 1)) / COVER_MAX_COUNT)
  const coverSize = withCovers ? Math.min(Math.round(220 * scale), maxCoverSize) : 0

  let cursor = titleZoneBottom(titleLines) + DESCENT * WHO_SIZE + GAP_TITLE_CONTENT
  const headlineLabelBase = cursor + ASCENT * LABEL_SIZE
  cursor = headlineLabelBase + DESCENT * LABEL_SIZE + GAP_LABEL_HEADLINE
  const headlineBase = cursor + ASCENT * headlineSize
  cursor = headlineBase + DESCENT * headlineSize + GAP_HEADLINE_ARTIST
  const artistBase = cursor + ASCENT * ARTIST_SIZE
  cursor = artistBase + DESCENT * ARTIST_SIZE + GAP_ARTIST_BLOCK

  let coverTop: number | null = null
  if (withCovers) {
    coverTop = cursor
    cursor += coverSize + GAP_COVER_ROWS
  }

  const rowsTop = cursor
  const rowsBottom = rowsTop + rowCount * rowHeight
  const footerBase = height - FOOTER_RESERVE
  if (rowsBottom > footerBase - ROWS_GAP_BOTTOM) return null

  return {
    rowHeight,
    rowsTop,
    coverSize,
    coverTop,
    artistBase,
    headlineBase,
    headlineLabelBase,
    headlineSize,
    footerBase
  }
}

/** 按内容与画布求版式：先带封面收紧，放不下再去掉封面带，仍放不下才报错 */
const resolveLayout = (
  width: number,
  height: number,
  rowCount: number,
  titleLines: number
): CardLayout => {
  for (const withCovers of [true, false]) {
    for (let scale = 1; scale >= MIN_SCALE - 1e-9; scale -= SCALE_STEP) {
      const layout = tryLayout(width, height, rowCount, titleLines, scale, withCovers)
      if (layout) return layout
    }
  }
  throw createApiError(
    500,
    SERVER_ERROR_CODES.YEAR_REVIEW_CARD_RENDER_FAILED,
    '卡片内容超出可用版式'
  )
}

const buildSvg = (
  payload: PersonalYearReview | SystemYearReview,
  scope: 'USER' | 'SYSTEM',
  size: { width: number; height: number },
  covers: readonly (CoverImage | null)[],
  rows: readonly CardRow[],
  titleLines: readonly string[],
  layout: CardLayout,
  locale: CardLocale
): string => {
  const { width, height } = size
  const text = locale === 'en-US' ? yearReviewCardEnUS : yearReviewCardZhCN
  const isPersonal = scope === 'USER'
  const personal = payload as PersonalYearReview
  const system = payload as SystemYearReview

  const headline = isPersonal ? personal.totals.requests : system.songs.total
  const headlineLabel = isPersonal ? text.headlinePersonal : text.headlineSystem
  const headlineUnit = isPersonal ? text.unitRequests : text.unitSubmissions
  const who = isPersonal ? personal.user.name : system.siteTitle
  const topArtist = isPersonal ? personal.topArtists[0]?.name : system.topArtists[0]?.name
  const keyword = isPersonal ? personal.soul.genre : null
  const whoBase = titleZoneBottom(titleLines.length)

  const {
    rowHeight,
    rowsTop,
    coverSize,
    coverTop,
    artistBase,
    headlineBase,
    headlineLabelBase,
    headlineSize,
    footerBase
  } = layout

  // 大数字与单位同行：数字宽度按等宽字体估算，单位紧跟其后
  const unitX = PAD + String(headline).length * headlineSize * 0.58 + 28

  const coverNodes =
    coverTop === null
      ? ''
      : covers
          .slice(0, COVER_MAX_COUNT)
          .map((cover, index) => {
            const x = PAD + index * (coverSize + COVER_GAP)
            if (!cover) {
              return `<rect x="${x}" y="${coverTop}" width="${coverSize}" height="${coverSize}" rx="24" fill="rgba(255,255,255,0.18)"/>`
            }
            return `<image x="${x}" y="${coverTop}" width="${coverSize}" height="${coverSize}" preserveAspectRatio="xMidYMid slice" href="data:${cover.mime};base64,${cover.buffer.toString('base64')}"/>`
          })
          .join('\n')

  const rowNodes = rows
    .map((row, index) => {
      const y = rowsTop + index * rowHeight
      const baseline = y + rowHeight * 0.625
      return `<text x="${PAD}" y="${baseline}" font-family="${FONT_STACK}" font-size="${ROW_TEXT_SIZE - 4}" fill="rgba(255,255,255,0.78)">${escapeXml(row.label)}</text>
<text x="${width - PAD}" y="${baseline}" text-anchor="end" font-family="${FONT_STACK}" font-size="${ROW_TEXT_SIZE}" font-weight="700" fill="#ffffff">${escapeXml(row.value)}</text>
<rect x="${PAD}" y="${y + rowHeight * 0.8125}" width="${width - PAD * 2}" height="2" fill="rgba(255,255,255,0.16)"/>`
    })
    .join('\n')

  const gradient = isPersonal
    ? ['#a78bfa', '#c084fc', '#f472b6']
    : ['#2563eb', '#3b82f6', '#06b6d4']

  // 关键词放右上角，与标题区同高，避免与大数字抢位
  const keywordNode = keyword
    ? `<text x="${width - PAD}" y="${whoBase}" text-anchor="end" font-family="${FONT_STACK}" font-size="52" font-weight="700" fill="#fde047">${escapeXml(keyword)}</text>`
    : ''

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${gradient[0]}"/>
<stop offset="0.5" stop-color="${gradient[1]}"/>
<stop offset="1" stop-color="${gradient[2]}"/>
</linearGradient>
</defs>
<rect width="${width}" height="${height}" fill="url(#bg)"/>
<circle cx="${width - 120}" cy="220" r="420" fill="#ffffff" opacity="0.12"/>
<circle cx="80" cy="${height - 260}" r="360" fill="#ffffff" opacity="0.1"/>
<text x="${PAD}" y="${EYEBROW_BASE}" font-family="${FONT_STACK}" font-size="38" letter-spacing="8" fill="rgba(255,255,255,0.85)">VOICEHUB · ANNUAL REPORT</text>
${titleLines
  .map(
    (line, index) =>
      `<text x="${PAD}" y="${TITLE_FIRST_BASE + index * TITLE_STEP}" font-family="${FONT_STACK}" font-size="${TITLE_SIZE}" font-weight="800" fill="#ffffff">${escapeXml(line)}</text>`
  )
  .join('\n')}
${who ? `<text x="${PAD}" y="${whoBase}" font-family="${FONT_STACK}" font-size="${WHO_SIZE}" fill="rgba(255,255,255,0.9)">${escapeXml(who)}</text>` : ''}
${keywordNode}
<text x="${PAD}" y="${headlineLabelBase}" font-family="${FONT_STACK}" font-size="${LABEL_SIZE}" fill="rgba(255,255,255,0.85)">${escapeXml(headlineLabel)}</text>
<text x="${PAD}" y="${headlineBase}" font-family="${FONT_STACK}" font-size="${headlineSize}" font-weight="900" fill="#ffffff">${escapeXml(headline)}</text>
<text x="${unitX}" y="${headlineBase}" font-family="${FONT_STACK}" font-size="56" fill="rgba(255,255,255,0.9)">${escapeXml(headlineUnit)}</text>
${topArtist ? `<text x="${PAD}" y="${artistBase}" font-family="${FONT_STACK}" font-size="${ARTIST_SIZE}" fill="rgba(255,255,255,0.9)">${escapeXml(text.topArtist)} · ${escapeXml(topArtist)}</text>` : ''}
${coverNodes}
${rowNodes}
<text x="${PAD}" y="${footerBase}" font-family="${FONT_STACK}" font-size="${FOOTER_SIZE}" fill="rgba(255,255,255,0.8)">${escapeXml(payload.siteTitle)} · ${escapeXml(text.footer)}</text>
</svg>`
}

/** 渲染分享卡片 PNG；按 shareId:size:locale 缓存 10 分钟 */
export const renderShareCard = async (
  shareId: string,
  scope: 'USER' | 'SYSTEM',
  payload: PersonalYearReview | SystemYearReview,
  sizeKey: CardSizeKey,
  locale: CardLocale
): Promise<Buffer> =>
  cardCache.resolve(`${shareId}:${sizeKey}:${locale}`, async () => {
    const size = CARD_SIZES[sizeKey]
    const text = locale === 'en-US' ? yearReviewCardEnUS : yearReviewCardZhCN
    const rows =
      scope === 'USER'
        ? personalRows(payload as PersonalYearReview, text, locale)
        : systemRows(payload as SystemYearReview, text)
    const title =
      scope === 'USER'
        ? text.titlePersonal(payload.year)
        : text.titleSystem(payload.year)
    // 标题按可用宽度折行，避免长标题（英文尤甚）越出左右内边距
    const titleLines = wrapText(title, Math.floor((size.width - PAD * 2) / TITLE_SIZE), 2)
    const layout = resolveLayout(size.width, size.height, rows.length, titleLines.length)

    const covers = layout.coverTop === null ? [] : await loadCovers(collectCoverUrls(payload, scope))
    const sharp = await loadSharp()
    const svg = buildSvg(payload, scope, size, covers, rows, titleLines, layout, locale)
    const rendered = await sharp(Buffer.from(svg))
      .resize(size.width, size.height, { fit: 'cover' })
      .png({ compressionLevel: 8 })
      .toBuffer()
    return rendered as Buffer
  })

export const resolveCardLocale = (value: unknown): CardLocale =>
  value === 'en-US' ? 'en-US' : 'zh-CN'
