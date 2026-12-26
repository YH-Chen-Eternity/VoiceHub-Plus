import { defineEventHandler, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { resolveYear, resolveYearRange } from '~~/server/utils/year-review/common'
import { createShare } from '~~/server/utils/year-review/share'
import { isSuperAdminUser } from '~~/server/utils/year-review/scope'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createApiError(401, SERVER_ERROR_CODES.AUTH_LOGIN_REQUIRED, '请先登录')
  }

  const body = (await readBody(event).catch(() => ({}))) as Record<string, unknown>
  const scope = body?.scope === 'SYSTEM' ? 'SYSTEM' : body?.scope === 'USER' ? 'USER' : null
  if (!scope) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '分享范围不正确')
  }

  const range = await resolveYearRange()
  const year = resolveYear(body?.year, range)
  const hideIdentity = body?.hideIdentity === true

  try {
    const { item, token } = await createShare(event, {
      scope,
      year,
      hideIdentity,
      userId: user.id,
      isSuperAdmin: isSuperAdminUser(user)
    })
    return { success: true, data: { ...item, token } }
  } catch (error: any) {
    if (typeof error?.statusCode === 'number' && error.statusCode < 500) throw error
    console.error('[YearReview] 生成分享链接失败:', error)
    throw createApiError(
      500,
      SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_CREATE_FAILED,
      '生成分享链接失败'
    )
  }
})
