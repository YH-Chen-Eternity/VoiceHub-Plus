import { defineEventHandler } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { listOwnShares } from '~~/server/utils/year-review/share'
import { isSuperAdminUser } from '~~/server/utils/year-review/scope'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createApiError(401, SERVER_ERROR_CODES.AUTH_LOGIN_REQUIRED, '请先登录')
  }
  const items = await listOwnShares(event, user.id, isSuperAdminUser(user))
  return { success: true, data: { items } }
})
