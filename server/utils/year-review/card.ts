import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerTimestamp } from '~~/server/utils/serverTime'
import { detectImageFormat } from '~~/server/utils/imageSecurity'
import { isHostnameAllowed, parseAllowedHosts } from '~~/server/utils/imageProxyPolicy'
import { getPlatformDisplayName } from '~~/app/utils/platforms'
import { yearReview as zhYearReview } from '~~/app/utils/locale/zh-CN'
import { yearReview as enYearReview } from '~~/app/utils/locale/en-US'
import type { PersonalYearReview, SystemYearReview } from '~~/types/year-review'
import { createKeyedTtlCache } from './cache'

/** 卡片尺寸：竖长图（朋友圈 / 聊天）与 3:4 版 */
export const CARD_SIZES = {
  tall: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1440 }
} as const

export type CardSizeKey = keyof typeof CARD_SIZES
export type CardLocale = 'zh-CN' | 'en-US'

/** 封面拉取上限：单张 4 MB、最多 6 张，整体预算 8 秒 */
const COVER_MAX_BYTES = 4 * 1024 * 1024
const COVER_MAX_COUNT = 6
const COVER_BUDGET_MS = 8000
const COVER_TIMEOUT_MS = 6000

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

const fetchCover = async (url: string): Promise<Buffer | null> => {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (!isHostnameAllowed(parsed.hostname, ALLOWED_IMAGE_HOSTS)) return null
    const response = await fetch(url, { signal: AbortSignal.timeout(COVER_TIMEOUT_MS) })
    if (!response.ok) return null
    const declared = Number(response.headers.get('content-length') || 0)
    if (declared > COVER_MAX_BYTES) return null
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > COVER_MAX_BYTES) return null
    // 只按魔数放行栅格图，SVG 与 HTML 一律拒绝
    return detectImageFormat(buffer) ? buffer : null
  } catch {
    return null
  }
}

/** 拉取前若干张封面；超预算或失败时降级为占位色块 */
const loadCovers = async (urls: readonly (string | null)[]): Promise<(Buffer | null)[]> => {
  const deadline = getServerTimestamp() + COVER_BUDGET_MS
  const targets = urls.slice(0, COVER_MAX_COUNT)
  return Promise.all(
    targets.map(async (url) => {
      if (!url || getServerTimestamp() >= deadline) return null
      return fetchCover(url)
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
      ...personal.topSongs.slice(0, 4).map((song) => song.cover),
      ...personal.topArtists.slice(0, 2).map((artist) => artist.cover)
    ]
  }
  return (payload as SystemYearReview).topSongs.slice(0, COVER_MAX_COUNT).map((song) => song.cover)
}

// 服务端渲染需要本机 CJK 字体；按常见发行版字体名与项目自带回退字体排列
const FONT_STACK =
  "'Noto Sans CJK SC','Noto Sans SC','Source Han Sans SC','WenQuanYi Micro Hei','Droid Sans Fallback',sans-serif"

interface CardRow {
  label: string
  value: string
}

const personalRows = (
  d: PersonalYearReview,
  text: typeof zhYearReview,
  locale: CardLocale
): CardRow[] => {
  const rows: CardRow[] = [
    { label: text.card.played, value: `${d.totals.played}` },
    { label: text.card.votesCast, value: `${d.totals.votes}` },
    { label: text.card.likesReceived, value: `${d.totals.likesReceived}` },
    { label: text.card.activeDays, value: `${d.activity.days}` },
    { label: text.card.longestStreak, value: `${d.activity.streak}` }
  ]
  if (d.topArtists[0]) rows.push({ label: text.card.topArtist, value: d.topArtists[0].name })
  if (d.platforms[0]) {
    rows.push({
      label: text.card.topPlatform,
      value: `${getPlatformDisplayName(d.platforms[0].key, null, locale)} ${d.platforms[0].percent}%`
    })
  }
  return rows
}

const systemRows = (d: SystemYearReview, text: typeof zhYearReview): CardRow[] => [
  { label: text.card.played, value: `${d.songs.played}` },
  { label: text.card.playedRate, value: `${d.songs.playedRate}%` },
  { label: text.card.newUsers, value: `${d.users.newUsers}` },
  { label: text.card.activeUsers, value: `${d.users.activeUsers}` },
  { label: text.card.totalVotes, value: `${d.votes.total}` },
  { label: text.card.communityPosts, value: `${d.community.posts}` }
]

const buildSvg = (
  payload: PersonalYearReview | SystemYearReview,
  scope: 'USER' | 'SYSTEM',
  size: { width: number; height: number },
  covers: readonly (Buffer | null)[],
  locale: CardLocale
): string => {
  const { width, height } = size
  const text = locale === 'en-US' ? enYearReview : zhYearReview
  const isPersonal = scope === 'USER'
  const personal = payload as PersonalYearReview
  const system = payload as SystemYearReview

  const headline = isPersonal ? personal.totals.requests : system.songs.total
  const headlineLabel = isPersonal ? text.card.headlinePersonal : text.card.headlineSystem
  const headlineUnit = isPersonal ? text.card.unitRequests : text.card.unitSubmissions
  const who = isPersonal ? personal.user.name : system.siteTitle
  const title = isPersonal
    ? text.card.titlePersonal(payload.year)
    : text.card.titleSystem(payload.year)
  const rows = isPersonal ? personalRows(personal, text, locale) : systemRows(system, text)
  const topArtist = isPersonal ? personal.topArtists[0]?.name : system.topArtists[0]?.name
  const keyword = isPersonal ? personal.soul.genre : null

  const pad = 96
  const rowHeight = 96
  const footerBase = height - 96

  // 自下而上排版：页脚 → 数据行 → 封面 → 大数字 → 标题，互不重叠
  const rowsBottom = footerBase - 56
  const rowsTop = rowsBottom - rows.length * rowHeight
  const coverSize = 220
  const coverGap = 24
  const coverTop = rowsTop - 48 - coverSize
  const artistBase = coverTop - 36
  const headlineBase = artistBase - 150
  const headlineLabelBase = headlineBase - 200

  const titleLines = wrapText(title, 12, 2)
  const titleBottom = 260 + titleLines.length * 88
  const whoBase = titleBottom + 20

  // 大数字与单位同行：数字宽度按等宽字体估算，单位紧跟其后
  const headlineSize = 200
  const headlineWidth = String(headline).length * headlineSize * 0.58
  const unitX = pad + headlineWidth + 28

  const coverNodes = covers
    .map((buffer, index) => {
      const x = pad + index * (coverSize + coverGap)
      if (!buffer) {
        return `<rect x="${x}" y="${coverTop}" width="${coverSize}" height="${coverSize}" rx="24" fill="rgba(255,255,255,0.18)"/>`
      }
      return `<image x="${x}" y="${coverTop}" width="${coverSize}" height="${coverSize}" preserveAspectRatio="xMidYMid slice" href="data:image/jpeg;base64,${buffer.toString('base64')}"/>`
    })
    .join('\n')

  const rowNodes = rows
    .map((row, index) => {
      const y = rowsTop + index * rowHeight
      return `<text x="${pad}" y="${y + 60}" font-family="${FONT_STACK}" font-size="40" fill="rgba(255,255,255,0.78)">${escapeXml(row.label)}</text>
<text x="${width - pad}" y="${y + 60}" text-anchor="end" font-family="${FONT_STACK}" font-size="44" font-weight="700" fill="#ffffff">${escapeXml(row.value)}</text>
<rect x="${pad}" y="${y + 78}" width="${width - pad * 2}" height="2" fill="rgba(255,255,255,0.16)"/>`
    })
    .join('\n')

  const gradient = isPersonal
    ? ['#a78bfa', '#c084fc', '#f472b6']
    : ['#2563eb', '#3b82f6', '#06b6d4']

  // 关键词放右上角，与标题区同高，避免与大数字抢位
  const keywordNode = keyword
    ? `<text x="${width - pad}" y="${whoBase}" text-anchor="end" font-family="${FONT_STACK}" font-size="52" font-weight="700" fill="#fde047">${escapeXml(keyword)}</text>`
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
<text x="${pad}" y="150" font-family="${FONT_STACK}" font-size="38" letter-spacing="8" fill="rgba(255,255,255,0.85)">VOICEHUB · ANNUAL REPORT</text>
${titleLines
  .map(
    (line, index) =>
      `<text x="${pad}" y="${260 + index * 88}" font-family="${FONT_STACK}" font-size="76" font-weight="800" fill="#ffffff">${escapeXml(line)}</text>`
  )
  .join('\n')}
${who ? `<text x="${pad}" y="${whoBase}" font-family="${FONT_STACK}" font-size="44" fill="rgba(255,255,255,0.9)">${escapeXml(who)}</text>` : ''}
${keywordNode}
<text x="${pad}" y="${headlineLabelBase}" font-family="${FONT_STACK}" font-size="44" fill="rgba(255,255,255,0.85)">${escapeXml(headlineLabel)}</text>
<text x="${pad}" y="${headlineBase}" font-family="${FONT_STACK}" font-size="${headlineSize}" font-weight="900" fill="#ffffff">${escapeXml(headline)}</text>
<text x="${unitX}" y="${headlineBase}" font-family="${FONT_STACK}" font-size="56" fill="rgba(255,255,255,0.9)">${escapeXml(headlineUnit)}</text>
${topArtist ? `<text x="${pad}" y="${artistBase}" font-family="${FONT_STACK}" font-size="42" fill="rgba(255,255,255,0.9)">${escapeXml(text.card.topArtist)} · ${escapeXml(topArtist)}</text>` : ''}
${coverNodes}
${rowNodes}
<text x="${pad}" y="${footerBase}" font-family="${FONT_STACK}" font-size="34" fill="rgba(255,255,255,0.8)">${escapeXml(payload.siteTitle)} · ${escapeXml(text.card.footer)}</text>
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
    const covers = await loadCovers(collectCoverUrls(payload, scope))
    const sharp = await loadSharp()
    const svg = buildSvg(payload, scope, size, covers, locale)
    const rendered = await sharp(Buffer.from(svg))
      .resize(size.width, size.height, { fit: 'cover' })
      .png({ compressionLevel: 8 })
      .toBuffer()
    return rendered as Buffer
  })

export const resolveCardLocale = (value: unknown): CardLocale =>
  value === 'en-US' ? 'en-US' : 'zh-CN'
