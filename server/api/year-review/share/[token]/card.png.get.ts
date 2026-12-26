import { defineEventHandler, getCookie, getQuery, getRequestURL, setHeader } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getClientIP } from '~~/server/utils/ip-utils'
import { checkDistributedRateLimit } from '~~/server/utils/rateLimiter'
import { loadShareByToken } from '~~/server/utils/year-review/share'
import { isValidShareToken } from '~~/server/utils/year-review/pure'
import { renderShareCard, resolveCardLocale, type CardSizeKey } from '~~/server/utils/year-review/card'

const tokenFromPath = (event) => {
  const segments = getRequestURL(event).pathname.split('/').filter(Boolean)
  const index = segments.indexOf('share')
  return index >= 0 ? segments[index + 1] || '' : ''
}

export default defineEventHandler(async (event) => {
  const token = tokenFromPath(event)
  if (!isValidShareToken(token)) {
    throw createApiError(404, SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_NOT_FOUND, '分享链接不存在')
  }

  const limit = await checkDistributedRateLimit(
    `year_review_card:${getClientIP(event)}`,
    30,
    60 * 1000
  )
  if (!limit.isAllowed) {
    throw createApiError(
      429,
      SERVER_ERROR_CODES.COMMON_RATE_LIMITED_SECONDS,
      '访问过于频繁，请稍后再试',
      { params: ['60'] }
    )
  }

  const size = getQuery(event).size === 'square' ? 'square' : 'tall'
  const locale = resolveCardLocale(getCookie(event, 'voicehub.locale'))

  try {
    const row = await loadShareByToken(token)
    const png = await renderShareCard(
      row.id,
      row.scope as 'USER' | 'SYSTEM',
      row.payload as any,
      size as CardSizeKey,
      locale
    )
    // /api/** 默认 no-store，卡片图必须是真实可缓存的 PNG 地址，否则微信抓取会重复回源
    setHeader(event, 'Content-Type', 'image/png')
    setHeader(event, 'Content-Length', png.length)
    setHeader(event, 'X-Content-Type-Options', 'nosniff')
    setHeader(event, 'Cache-Control', 'public, max-age=600')
    return new Uint8Array(png)
  } catch (error: any) {
    if (typeof error?.statusCode === 'number' && error.statusCode < 500) throw error
    console.error('[YearReview] 分享卡片渲染失败:', error)
    throw createApiError(
      500,
      SERVER_ERROR_CODES.YEAR_REVIEW_CARD_RENDER_FAILED,
      '分享卡片生成失败'
    )
  }
})
