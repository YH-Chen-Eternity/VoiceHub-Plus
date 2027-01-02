import { and, eq, isNull } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { authSessions, users } from '~/drizzle/schema'
import { createApiError } from '~~/server/utils/apiError'
import { getServerDate } from '~~/server/utils/serverTime'
import { cancelAccountDeletion } from '~~/server/utils/accountDeletion'
import { verifyAccountDeletionCancelToken } from '~~/server/utils/accountDeletionToken'

// 注销宽限期邮件链接撤销：不需要登录态，凭邮件里的限时令牌放行。
// 令牌与账号当前 deletionRequestedAt 精确比对，重新申请后旧链接失效。
export default defineEventHandler(async (event) => {
  const body = await readBody(event).catch(() => ({}))
  const token = typeof body?.token === 'string' ? body.token.trim() : ''
  if (!token) {
    throw createApiError(400, 'DELETE_ACCOUNT_CANCEL_LINK_INVALID', '撤销链接无效或已过期')
  }

  const payload = verifyAccountDeletionCancelToken(token)
  if (!payload) {
    throw createApiError(400, 'DELETE_ACCOUNT_CANCEL_LINK_INVALID', '撤销链接无效或已过期')
  }

  const [row] = await db
    .select({
      id: users.id,
      status: users.status,
      deletionRequestedAt: users.deletionRequestedAt
    })
    .from(users)
    .where(eq(users.id, payload.userId))
    .limit(1)

  // 账号已不存在、不在宽限期，或申请时间与令牌不符（重新申请过 / 已撤销 / 已被清理）都按失效处理
  const requestedAt = row?.deletionRequestedAt ? new Date(row.deletionRequestedAt).getTime() : NaN
  if (!row || row.status !== 'pending_deletion' || requestedAt !== payload.requestedAt) {
    throw createApiError(400, 'DELETE_ACCOUNT_CANCEL_LINK_INVALID', '撤销链接无效或已过期')
  }

  await cancelAccountDeletion(row.id, '通过邮件链接撤销注销')

  // 撤销后让此前签发的登录会话全部失效，用户需要重新登录
  const now = getServerDate()
  await db
    .update(authSessions)
    .set({ revokedAt: now, revokedReason: 'account_deletion_cancelled' })
    .where(and(eq(authSessions.userId, row.id), isNull(authSessions.revokedAt)))

  return { success: true }
})
