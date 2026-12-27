import { defineEventHandler, getQuery } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { resolveYear, resolveYearRange } from '~~/server/utils/year-review/common'
import { getPersonalYearReview } from '~~/server/utils/year-review/personal'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createApiError(401, SERVER_ERROR_CODES.AUTH_LOGIN_REQUIRED, '请先登录')
  }

  try {
    const range = await resolveYearRange()
    const year = resolveYear(getQuery(event).year, range)
    const data = await getPersonalYearReview(user.id, year, range)
    return { success: true, data }
  } catch (error: any) {
    if (typeof error?.statusCode === 'number' && error.statusCode < 500) throw error
    console.error('[YearReview] 个人年度报告聚合失败:', error)
    throw createApiError(
      500,
      SERVER_ERROR_CODES.USER_YEAR_REVIEW_FETCH_FAILED,
      '获取年度总结失败'
    )
  }
})
