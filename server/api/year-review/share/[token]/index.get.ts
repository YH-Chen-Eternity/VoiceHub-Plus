import { defineEventHandler, getRequestURL, setHeader } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getClientIP } from '~~/server/utils/ip-utils'
import { checkDistributedRateLimit } from '~~/server/utils/rateLimiter'
import { formatDateTime } from '~/utils/timeUtils'
import { readShareByToken } from '~~/server/utils/year-review/share'
import { isValidShareToken, shareCardPath } from '~~/server/utils/year-review/pure'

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

  const limit = await checkDistributedRateLimit(`year_review_share:${getClientIP(event)}`, 60, 60 * 1000)
  if (!limit.isAllowed) {
    throw createApiError(429, SERVER_ERROR_CODES.COMMON_RATE_LIMITED_SECONDS, '访问过于频繁，请稍后再试', {
      params: ['60']
    })
  }

  const row = await readShareByToken(token)
  setHeader(event, 'Cache-Control', 'no-store')
  return {
    success: true,
    data: {
      scope: row.scope,
      year: row.year,
      payload: row.payload,
      cardUrl: shareCardPath(token),
      expiresAt: formatDateTime(row.expiresAt)
    }
  }
})
