import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { getClientIP } from '~~/server/utils/ip-utils'
import { isNeteaseRealIpEnabled, resolveNeteaseOutboundIp } from '~~/server/utils/neteaseRealIp'
import { getServerTimestamp } from '~~/server/utils/serverTime'
import { buildRedisKey, getRedisClient, isRedisConfigured } from '~~/server/utils/redis'

const neteaseEnhancedApiPromise = import('@mf-creations/neteasecloudmusicapi').then((mod) => {
  return (mod.default || {}) as Record<string, (params: Record<string, any>) => Promise<any>>
})

// 上游 SDK 自身不设超时，一次挂起会长期占住云函数实例（Pages 上会放大成整站 504），故加整体截止时间
const NETEASE_CALL_TIMEOUT_MS = 12000
// xeapi 公钥预热同样可能挂起，且模块级 promise 被所有请求共用，必须单独封顶
const NETEASE_CONFIG_TIMEOUT_MS = 5000
// 整体截止时间到期的机器可读标记，用于识别此类预期失败
const NETEASE_UPSTREAM_TIMEOUT_CODE = 'NETEASE_UPSTREAM_TIMEOUT'

// 803 补发缓存按二维码有效期保留，超出窗口只是不再回放，缓存本身不必立刻删除
const QR_REPLAY_CACHE_TTL_MS = 5 * 60 * 1000
// 补发窗口独立于缓存 TTL：登录 cookie 是一次性凭证，只在确认成功后极短时间内回放
const QR_REPLAY_WINDOW_MS = 10 * 1000
// 进程内缓存上限，防止匿名请求用随机 unikey 撑爆内存
const QR_REPLAY_CACHE_LIMIT = 500
// 发起方标识：只有领取该二维码的客户端才能取回补发结果
const QR_OWNER_COOKIE = 'vh_qr_owner'
const QR_OWNER_COOKIE_PATH = '/api/api-enhanced/netease'
const QR_OWNER_COOKIE_MAX_AGE = 300
// 补发缓存读写的独立超时：Redis 抖动不能拖慢或打断登录
const REDIS_OP_TIMEOUT_MS = 300

interface QrReplayEntry {
  body: Record<string, any>
  storedAt: number
}

// 进程内补发缓存：单实例下命中最快；多实例场景由 Redis 兜底
const qrReplayCache = new Map<string, QrReplayEntry>()

// 本文件不依赖 h3 的自动导入（测试夹具只提供部分导出），直接读 Node 原生请求头
const readRequestHeaders = (event: any): Record<string, any> =>
  (event?.node?.req?.headers || {}) as Record<string, any>

const readCookieValue = (event: any, name: string): string => {
  const headers = readRequestHeaders(event)
  const cookieText = headers?.cookie ? String(headers.cookie) : ''
  if (!cookieText) return ''
  const matched = cookieText.match(new RegExp(`(?:^|;\\s*)${name}=([0-9a-f]+)`, 'i'))
  return matched?.[1] || ''
}

// 首次领取二维码时下发发起方标识；已有标识（同一浏览器继续扫码）不重复下发
const ensureQrOwner = (event: any): void => {
  if (readCookieValue(event, QR_OWNER_COOKIE)) return
  const owner = randomBytes(16).toString('hex')
  // 必须用 appendHeader：setHeader 会覆盖上游已下发的 set-cookie（如 NMTID）
  appendHeader(
    event,
    'set-cookie',
    `${QR_OWNER_COOKIE}=${owner}; Path=${QR_OWNER_COOKIE_PATH}; Max-Age=${QR_OWNER_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax`
  )
}

const qrReplayCacheKey = (owner: string, unikey: string) => `${owner}:${unikey}`

const pruneQrReplayCache = (now: number): void => {
  for (const [key, entry] of qrReplayCache) {
    if (now - entry.storedAt > QR_REPLAY_CACHE_TTL_MS) qrReplayCache.delete(key)
  }
  // Map 保持插入顺序，超限时从最旧条目开始淘汰
  while (qrReplayCache.size > QR_REPLAY_CACHE_LIMIT) {
    const oldest = qrReplayCache.keys().next().value
    if (oldest === undefined) break
    qrReplayCache.delete(oldest)
  }
}

const redisReplayKey = (owner: string, unikey: string) =>
  buildRedisKey('netease', 'qr-replay', owner, unikey)

async function withRedisDeadline<T>(task: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), REDIS_OP_TIMEOUT_MS)
      })
    ])
  } catch (error: unknown) {
    // 缓存读写失败只影响补发，登录本身照常返回
    console.warn(`[Netease] 扫码补发缓存异常: ${error instanceof Error ? error.message : String(error)}`)
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// 803 确认成功时暂存结果，供同一发起方的后续查询回放
const rememberQrLoginResult = async (
  owner: string,
  unikey: string,
  body: Record<string, any>
): Promise<void> => {
  const storedAt = getServerTimestamp()
  qrReplayCache.set(qrReplayCacheKey(owner, unikey), { body, storedAt })
  pruneQrReplayCache(storedAt)
  if (!isRedisConfigured()) return
  await withRedisDeadline(async () => {
    const client = await getRedisClient()
    if (!client) return null
    await client.set(
      redisReplayKey(owner, unikey),
      JSON.stringify({ body, storedAt }),
      { PX: QR_REPLAY_CACHE_TTL_MS }
    )
    return null
  })
}

// 只回放窗口内、且属于同一发起方的 803 结果；其它二维码互不影响
const findQrLoginResult = async (
  owner: string,
  unikey: string
): Promise<Record<string, any> | null> => {
  const now = getServerTimestamp()
  const cached = qrReplayCache.get(qrReplayCacheKey(owner, unikey))
  if (cached && now - cached.storedAt <= QR_REPLAY_WINDOW_MS) {
    // 不做「命中即删」：前端补查与轮询可能并发，删掉会让后到的请求拿到「已过期」
    return cached.body
  }
  if (!isRedisConfigured()) return null
  const entry = await withRedisDeadline(async () => {
    const client = await getRedisClient()
    if (!client) return null
    const key = redisReplayKey(owner, unikey)
    const raw = await client.get(key)
    if (!raw) return null
    // 多实例下以 Redis 的剩余 TTL 反推写入年龄，避免各实例时钟不一致
    const ttl = await client.pTTL(key)
    if (ttl <= 0 || QR_REPLAY_CACHE_TTL_MS - ttl > QR_REPLAY_WINDOW_MS) return null
    return JSON.parse(raw) as { body: Record<string, any> }
  })
  return entry?.body ?? null
}

const handleQrLoginCheck = async (
  event: any,
  params: Record<string, any>,
  body: Record<string, any> | null | undefined
): Promise<Record<string, any> | null> => {
  const unikey = String(params.key || '')
  if (!unikey) return null
  const owner = readCookieValue(event, QR_OWNER_COOKIE)
  // 没有发起方标识的客户端既不缓存也不回放，保持改造前的一次性行为
  if (!owner) return null
  if (body?.code === 803) {
    await rememberQrLoginResult(owner, unikey, body)
    return null
  }
  return await findQrLoginResult(owner, unikey)
}

async function withDeadline<T>(task: Promise<T>, ms: number, endpoint: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(createError({
          statusCode: 504,
          statusMessage: NETEASE_UPSTREAM_TIMEOUT_CODE,
          message: `网易云接口 ${endpoint} 调用超时`
        })), ms)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// 网易云接口白名单：只放行应用实际调用的端点（端点路径 → 允许的 HTTP 方法）
// 未列入的接口一律 403；新增或变更调用端点时必须同步此表（见 AGENTS.md 4.9）
const allowedEndpoints = new Map<string, Set<string>>([
  // 搜索 / 详情 / 封面 / 歌词 / 播放链接
  ['cloudsearch', new Set(['GET'])],
  ['search', new Set(['GET'])],
  ['song/detail', new Set(['GET'])],
  ['song/url/v1', new Set(['GET'])],
  ['album', new Set(['GET'])],
  ['lyric', new Set(['GET'])],
  ['lyric/new', new Set(['GET'])],
  // 播客节目列表
  ['dj/program', new Set(['GET'])],
  // 听歌识曲（音频指纹走请求体，仅 POST）
  ['audio/match', new Set(['POST'])],
  // 评论
  ['comment/music', new Set(['GET'])],
  ['comment/new', new Set(['GET'])],
  ['comment/floor', new Set(['GET'])],
  ['comment/like', new Set(['GET'])],
  // 扫码登录
  ['login/qr/key', new Set(['GET'])],
  ['login/qr/create', new Set(['GET'])],
  ['login/qr/check', new Set(['GET'])],
  ['login/status', new Set(['GET', 'POST'])],
  // 账号歌单
  ['user/playlist', new Set(['GET'])],
  ['playlist/create', new Set(['GET'])],
  ['playlist/delete', new Set(['GET'])],
  ['playlist/tracks', new Set(['GET'])],
  ['playlist/detail', new Set(['GET'])],
  ['playlist/track/all', new Set(['GET'])],
  // 播放记录 / 听歌上报
  ['record/recent/song', new Set(['GET'])],
  ['scrobble/v1', new Set(['GET'])],
  // 云盘上传（文件本体由客户端直传，仅令牌与完成回调经服务端）
  ['cloud/upload/token', new Set(['POST'])],
  ['cloud/upload/complete', new Set(['POST'])]
])

// xeapi 公钥缓存文件路径（由 generateConfig 写入系统临时目录）
const xeapiPublicKeyPath = join(tmpdir(), 'xeapi_public_key')

let ncmConfigReady = false
let ncmConfigPromise: Promise<void> | null = null

const ensureNcmConfig = (): Promise<void> => {
  if (ncmConfigReady) return Promise.resolve()
  if (!ncmConfigPromise) {
    ncmConfigPromise = import('@mf-creations/neteasecloudmusicapi/generateConfig.js')
      .then((mod) => (mod.default || mod)())
      .then(() => {
        if (existsSync(xeapiPublicKeyPath)) {
          ncmConfigReady = true
          console.log('[Netease] xeapi 公钥初始化完成')
        } else {
          console.error('[Netease] xeapi 公钥生成失败，下次请求将重试')
        }
      })
      .catch((error: unknown) => {
        console.error('[Netease] xeapi 配置初始化失败:', error)
      })
      .finally(() => {
        ncmConfigPromise = null
      })
  }
  return ncmConfigPromise
}

// 预热配置，不阻塞启动
ensureNcmConfig()

const normalizeParams = (input: Record<string, any>) => {
  const output: Record<string, any> = {}
  for (const [key, value] of Object.entries(input || {})) {
    if (value === undefined || value === null || value === '') {
      continue
    }
    output[key] = Array.isArray(value) ? value[value.length - 1] : value
  }
  return output
}

const RESERVED_COOKIE_NAMES = new Set([
  'auth-token',
  'binding-token',
  'pre-auth-token',
  'webauthn_challenge'
])

// 阻止上游网易云响应覆写本站认证/安全 Cookie 或注入跨子域 Domain。
const sanitizeUpstreamCookies = (rawCookies: unknown[]): string[] => {
  const sanitized: string[] = []
  for (const item of rawCookies) {
    if (typeof item !== 'string') continue
    if (/[\r\n\0]/.test(item)) continue
    const parts = item.split(';')
    const pair = (parts[0] || '').trim()
    const eqIndex = pair.indexOf('=')
    if (eqIndex <= 0) continue
    const name = pair.slice(0, eqIndex).trim().toLowerCase()
    if (
      !name ||
      RESERVED_COOKIE_NAMES.has(name) ||
      name.startsWith('oauth_csrf') ||
      name.startsWith('oauth_full_state') ||
      name.startsWith('oauth_compact_state') ||
      name.startsWith('__host-') ||
      name.startsWith('__secure-')
    ) {
      continue
    }
    const filteredAttrs = parts
      .slice(1)
      .map((attr) => attr.trim())
      .filter((attr) => attr.length > 0 && !/^domain\s*=/i.test(attr))
    sanitized.push(filteredAttrs.length > 0 ? `${pair}; ${filteredAttrs.join('; ')}` : pair)
  }
  return sanitized
}

export default defineEventHandler(async (event) => {
  const rawPath = getRouterParam(event, 'path')
  const endpointPath = Array.isArray(rawPath) ? rawPath.join('/') : rawPath
  const method = getMethod(event)

  if (!endpointPath) {
    throw createError({
      statusCode: 400,
      message: '缺少网易云接口路径'
    })
  }

  if (!/^[a-z0-9/-]+$/i.test(endpointPath)) {
    throw createError({
      statusCode: 400,
      message: '网易云接口路径不合法'
    })
  }

  const allowedMethods = allowedEndpoints.get(endpointPath)
  if (!allowedMethods || !allowedMethods.has(method)) {
    console.warn(`[Netease] 拦截未放行的接口: ${method} ${endpointPath}`)
    throw createError({
      statusCode: 403,
      message: `禁止访问接口: ${endpointPath}`
    })
  }

  const action = endpointPath.replace(/\//g, '_').replace(/-/g, '_')
  const api = await neteaseEnhancedApiPromise
  const handler = api[action]

  if (typeof handler !== 'function') {
    throw createError({
      statusCode: 404,
      message: `未找到接口: ${endpointPath}`
    })
  }

  const queryParams = normalizeParams(getQuery(event))
  let bodyParams: Record<string, any> = {}

  if (method !== 'GET') {
    const body = await readBody(event).catch(() => ({}))
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      bodyParams = normalizeParams(body as Record<string, any>)
    }
  }

  // 全部白名单端点一律丢弃客户端传入的 realIP，避免成为任意 IP 伪造入口
  const params: Record<string, any> = Object.fromEntries(
    Object.entries({ ...queryParams, ...bodyParams }).filter(([key]) => key.toLowerCase() !== 'realip')
  )

  // 所有接口都透传访客真实 IP，网易云按请求来源 IP 判定地区；
  // 拿不到访客公网地址时不注入、也不回退，让上游按服务器真实出口请求
  delete params.realIP
  if (isNeteaseRealIpEnabled()) {
    const outboundIp = resolveNeteaseOutboundIp(getClientIP(event))
    if (outboundIp) params.realIP = outboundIp
  }

  // 等待 xeapi 公钥等配置就绪：超时或失败都继续，让上游错误以有界的失败返回，而不是无限等待
  await withDeadline(ensureNcmConfig(), NETEASE_CONFIG_TIMEOUT_MS, 'generateConfig').catch((error: unknown) => {
    console.warn(`[Netease] xeapi 配置初始化超时: ${error instanceof Error ? error.message : String(error)}`)
  })

  try {
    const result = await withDeadline(handler(params), NETEASE_CALL_TIMEOUT_MS, endpointPath)
    // 网易云只在确认成功那一次返回 803 + cookie，unikey 随即被消费；
    // 后续同键查询若不再是 803，按发起方回放暂存结果，避免网关抖动丢掉登录态
    if (endpointPath === 'login/qr/check') {
      const replayed = await handleQrLoginCheck(event, params, result?.body ?? result)
      if (replayed) return replayed
    }
    if (Array.isArray(result?.cookie) && result.cookie.length > 0) {
      const safeCookies = sanitizeUpstreamCookies(result.cookie)
      if (safeCookies.length > 0) {
        setHeader(event, 'set-cookie', safeCookies)
      }
    }
    if (typeof result?.status === 'number') {
      setResponseStatus(event, result.status)
    }
    // owner 必须在上游 set-cookie 之后追加，否则会被 setHeader 覆盖
    if (endpointPath === 'login/qr/key') {
      ensureQrOwner(event)
    }
    return result?.body ?? result
  } catch (error: any) {
    // 上游模块以 { status, body: { code, msg } } 形态抛出失败，真实原因在 body.msg
    const upstream = error?.body ?? null
    const upstreamMessage = upstream?.msg || upstream?.message || error?.message
    console.warn(`[Netease] ${endpointPath} 调用失败: ${error?.status || 500} ${upstreamMessage}`)
    const wrapped = createError({
      statusCode: error?.statusCode || error?.status || 500,
      message: upstreamMessage || '网易云接口调用失败',
      data: { endpoint: endpointPath, upstream }
    })
    // 截止时间到期的标记需要透传，否则重包后 Sentry 过滤无法识别
    if (error?.statusMessage === NETEASE_UPSTREAM_TIMEOUT_CODE) {
      wrapped.statusMessage = NETEASE_UPSTREAM_TIMEOUT_CODE
    }
    throw wrapped
  }
})
