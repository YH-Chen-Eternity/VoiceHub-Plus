// Copyright (C) 2026 YH-Chen
//
// This file is part of VoiceHub-Plus (an unofficial community edition),
// based on VoiceHub <https://github.com/laoshuikaixue/VoiceHub>.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.
import { eq } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { users } from '~/drizzle/schema'
import { createApiError } from '~~/server/utils/apiError'
import { getServerDate, getServerTimestamp } from '~~/server/utils/serverTime'
import { delStoreIfValue, getStore, parseStoreJson, verifyStateCode } from '~~/server/utils/captchaStore'
import { issueAccountDeletionCancelToken } from '~~/server/utils/accountDeletionToken'
import { revokeOtherAuthSessions } from '~~/server/utils/auth-session'
import { resolveSiteOrigin } from '~~/server/utils/siteOrigin'

// 注销确认：邮箱验证码通过后进入 30 天宽限期（宽限期内不能登录，只能凭确认邮件里的撤销链接恢复）
const GRACE_DAYS = 30

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) throw createApiError(401, 'AUTH_UNAUTHORIZED_ACCESS', '未授权访问')

  const body = await readBody(event)
  const code = (body?.code || '').toString().trim()
  if (!code) throw createApiError(400, 'DELETE_ACCOUNT_CODE_REQUIRED', '请输入邮箱验证码')

  const stateKey = `email-verify:${user.id}`
  const raw = await getStore(stateKey)
  const record = parseStoreJson<{ email: string; codeHash: string; expiresAt: number }>(raw)
  if (!record || typeof record.codeHash !== 'string') {
    throw createApiError(400, 'USER_SEND_CODE_FIRST', '请先获取邮箱验证码')
  }
  if (getServerTimestamp() > record.expiresAt) {
    await delStoreIfValue(stateKey, raw!)
    throw createApiError(400, 'USER_CODE_EXPIRED_RESEND', '验证码已过期，请重新获取')
  }
  if (!verifyStateCode(stateKey, code, record.codeHash)) {
    throw createApiError(400, 'USER_CODE_INVALID', '验证码错误')
  }
  await delStoreIfValue(stateKey, raw!)

  // 时间口径：这些列是 timestamp without time zone，存 UTC 墙钟
  const now = getServerDate()
  const scheduled = new Date(now.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000)

  await db
    .update(users)
    .set({
      status: 'pending_deletion',
      deletionRequestedAt: now,
      deletionScheduledAt: scheduled,
      statusChangedAt: now,
      updatedAt: now
    })
    .where(eq(users.id, user.id))

  // 确认邮件是宽限期内唯一的撤销入口：发送失败则回滚申请，保持账号可用
  let emailSent = false
  try {
    const [row] = await db
      .select({ email: users.email, username: users.username })
      .from(users)
      .where(eq(users.id, user.id))
      .limit(1)
    if (row?.email) {
      const { SmtpService } = await import('~~/server/services/smtpService')
      const smtp = SmtpService.getInstance()
      await smtp.initializeSmtpConfig()
      const cancelToken = issueAccountDeletionCancelToken(user.id, now.getTime())
      const cancelUrl = cancelToken
        ? `${resolveSiteOrigin(event, 'delete-account')}/cancel-account-deletion?token=${encodeURIComponent(cancelToken)}`
        : ''
      emailSent = cancelUrl
        ? await smtp.renderAndSend(row.email, 'account.deletion.scheduled', {
            username: row.username,
            graceDays: GRACE_DAYS,
            scheduledAt: scheduled.toLocaleString('zh-CN', { hour12: false }),
            cancelLinkExpire: '30 天',
            actionUrl: cancelUrl,
            actionText: '撤销注销申请'
          })
        : false
    }
  } catch (error: any) {
    console.error('发送注销受理邮件失败:', error)
  }
  if (!emailSent) {
    const rollbackAt = getServerDate()
    await db
      .update(users)
      .set({
        status: 'active',
        deletionRequestedAt: null,
        deletionScheduledAt: null,
        statusChangedAt: rollbackAt,
        updatedAt: rollbackAt
      })
      .where(eq(users.id, user.id))
    throw createApiError(500, 'DELETE_ACCOUNT_EMAIL_FAILED', '注销确认邮件发送失败，注销申请未生效，请稍后重试')
  }

  // 确认邮件已发出，宽限期生效：撤销该账号全部登录会话（含当前会话），之后只能凭邮件里的撤销链接恢复
  await revokeOtherAuthSessions(user.id, null, 'account_deletion_requested').catch((error) => {
    console.error('撤销注销账号会话失败:', error)
  })

  return { success: true, graceDays: GRACE_DAYS, scheduledAt: scheduled.toISOString() }
})
