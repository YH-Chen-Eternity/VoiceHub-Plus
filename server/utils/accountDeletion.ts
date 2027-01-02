/**
 * VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
 * Copyright (C) 2026 YH-Chen-Eternity
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 本文件为社区版新增代码；完整许可证见仓库根目录 LICENSE。
 */

import { eq } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { users } from '~/drizzle/schema'
import { getServerDate } from '~~/server/utils/serverTime'

/**
 * 撤销自助注销申请，把账号恢复为 active。
 *
 * 宽限期内账号不可登录，唯一撤销入口是确认邮件里的限时撤销链接
 * （公开接口 `/api/auth/cancel-account-deletion`）。reason 用于撤销通知邮件说明来源。
 */
export async function cancelAccountDeletion(userId: number, reason = '用户主动撤销') {
  const now = getServerDate()
  const [row] = await db
    .select({ email: users.email, username: users.username, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)

  await db
    .update(users)
    .set({
      status: 'active',
      deletionRequestedAt: null,
      deletionScheduledAt: null,
      statusChangedAt: now,
      updatedAt: now
    })
    .where(eq(users.id, userId))

  // 仅当原本确实处于注销宽限期时才发撤销通知，避免普通调用误发
  if (row?.status === 'pending_deletion' && row.email) {
    try {
      const { SmtpService } = await import('~~/server/services/smtpService')
      const smtp = SmtpService.getInstance()
      await smtp.initializeSmtpConfig()
      await smtp.renderAndSend(row.email, 'account.deletion.cancelled', {
        username: row.username,
        reason,
        cancelledAt: now.toLocaleString('zh-CN', { hour12: false })
      })
    } catch (error: any) {
      console.error('发送注销撤销邮件失败:', error)
    }
  }
}
