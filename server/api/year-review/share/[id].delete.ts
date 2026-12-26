import { defineEventHandler, getRequestURL } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { revokeShare } from '~~/server/utils/year-review/share'
import { isSuperAdminUser } from '~~/server/utils/year-review/scope'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createApiError(401, SERVER_ERROR_CODES.AUTH_LOGIN_REQUIRED, '请先登录')
  }

  const segments = getRequestURL(event).pathname.split('/').filter(Boolean)
  const shareIndex = segments.indexOf('share')
  const id = shareIndex >= 0 ? segments[shareIndex + 1] || '' : ''
  await revokeShare(id, user.id, isSuperAdminUser(user))
  return { success: true }
})
