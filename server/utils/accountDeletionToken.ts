/**
 * VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
 * Copyright (C) 2026 YH-Chen-Eternity
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 本文件为社区版新增代码；完整许可证见仓库根目录 LICENSE。
 */

import jwt from 'jsonwebtoken'

import { getServerTimestamp } from './serverTime.ts'

/**
 * 自助注销宽限期的邮件撤销链接令牌。
 *
 * 设计：
 * - 与登录令牌、找回密码令牌完全隔离的签名密钥（从主密钥派生独立上下文），
 *   即使被误送到其他端点也不会被当作会话或重置口令的凭据；
 * - 载荷绑定 userId 与本次申请时间 requestedAt，撤销接口会与库里的
 *   deletionRequestedAt 逐毫秒比对：用户重新申请注销后旧链接立即失效；
 * - 有效期与 30 天宽限期一致，逾期账号已被清理，链接自然失效。
 */
export const ACCOUNT_DELETION_CANCEL_TOKEN_AUDIENCE = 'voicehub-account-deletion-cancel'
export const ACCOUNT_DELETION_CANCEL_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60

const TOKEN_TYPE = 'account_deletion_cancel'

function signingKey(): string | null {
  const secret = process.env.JWT_SECRET
  return secret ? `${secret}::account-deletion-cancel` : null
}

export interface AccountDeletionCancelTokenPayload {
  userId: number
  requestedAt: number
}

export function issueAccountDeletionCancelToken(
  userId: number,
  requestedAt: number
): string | null {
  const key = signingKey()
  if (!key) return null
  if (!Number.isInteger(userId) || userId <= 0) return null
  if (!Number.isFinite(requestedAt)) return null
  return jwt.sign({ type: TOKEN_TYPE, userId, requestedAt }, key, {
    audience: ACCOUNT_DELETION_CANCEL_TOKEN_AUDIENCE,
    expiresIn: ACCOUNT_DELETION_CANCEL_TOKEN_TTL_SECONDS
  })
}

export function verifyAccountDeletionCancelToken(
  token: unknown,
  now: number = getServerTimestamp()
): AccountDeletionCancelTokenPayload | null {
  if (typeof token !== 'string' || !token) return null
  const key = signingKey()
  if (!key) return null
  try {
    const decoded = jwt.verify(token, key, {
      audience: ACCOUNT_DELETION_CANCEL_TOKEN_AUDIENCE,
      clockTimestamp: Math.floor(now / 1000)
    }) as Record<string, unknown>
    if (decoded.type !== TOKEN_TYPE) return null
    const userId = decoded.userId
    const requestedAt = decoded.requestedAt
    if (typeof userId !== 'number' || !Number.isInteger(userId) || userId <= 0) return null
    if (typeof requestedAt !== 'number' || !Number.isFinite(requestedAt)) return null
    return { userId, requestedAt }
  } catch {
    return null
  }
}
