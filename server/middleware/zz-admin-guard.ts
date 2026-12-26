/**
 * VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
 * Copyright (C) 2026 YH-Chen-Eternity
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 本文件为社区版新增代码；完整许可证见仓库根目录 LICENSE。
 */

import { getMethod, getRequestHeader, getRequestURL, readBody } from 'h3'
import { createApiError } from '~~/server/utils/apiError'
import { recordAdminAudit } from '~~/server/utils/admin-audit'
import { describeAdminAction, isAuditedGetPath, type AdminAuditDescriptor } from '~~/server/utils/adminAuditCatalog'
import { getRolePagesCached } from '~~/server/utils/rolePagesSettings'
import { ADMIN_PAGE_ROUTES, CONFIGURABLE_ROLES, resolveEffectivePages, type ConfigurableRole } from '~~/types/rolePages'

// 与歌曲管理员后台可见页面一致；这些路由内部仍各自校验 SONG_ADMIN 及以上权限
// 放歌员：只读概览与排期，不允许改任何数据
const BROADCASTER_ALLOWED_PATTERNS = [
  /^\/api\/admin\/stats(?:\/|$)/,
  /^\/api\/admin\/activities$/,
  /^\/api\/admin\/schedule\/full$/,
  /^\/api\/admin\/schedule\/song-pool$/,
  /^\/api\/admin\/replay-requests(?:\/|$)/,
  /^\/api\/admin\/semesters(?:\/|$)/,
  /^\/api\/admin\/play-times(?:\/|$)/
]

// 数据库页面仅超管可见（SUPER_ADMIN_ONLY_PAGES），其端点同步只允许超管：
// 这些接口可清空/重置数据，不能只依赖页面隐藏
const SUPER_ADMIN_ONLY_PATTERNS = [
  /^\/api\/admin\/database(?:\/|$)/,
  /^\/api\/admin\/db-status$/,
  /^\/api\/admin\/fix-sequence$/,
  // 年度报告为全站聚合口径，ADMIN 一律拒绝
  /^\/api\/admin\/year-review(?:\/|$)/
]

const SONG_ADMIN_ALLOWED_PATTERNS = [
  /^\/api\/admin\/schedule(?:\/|$)/,
  /^\/api\/admin\/songs(?:\/|$)/,
  /^\/api\/admin\/play-times(?:\/|$)/,
  /^\/api\/admin\/request-times(?:\/|$)/,
  /^\/api\/admin\/semesters(?:\/|$)/,
  /^\/api\/admin\/card-codes(?:\/|$)/,
  /^\/api\/admin\/stats(?:\/|$)/,
  /^\/api\/admin\/activities$/,
  /^\/api\/admin\/replay-requests(?:\/|$)/
]

async function readAuditBody(event: any) {
  const contentType = String(getRequestHeader(event, 'content-type') || '').toLowerCase()
  if (!contentType.includes('application/json')) return null
  const contentLength = Number(getRequestHeader(event, 'content-length') || 0)
  if (Number.isFinite(contentLength) && contentLength > 64 * 1024) return null
  try {
    return await readBody(event)
  } catch {
    return null
  }
}

export default defineEventHandler(async (event) => {
  const pathname = getRequestURL(event).pathname
  if (!pathname.startsWith('/api/')) return
  const lower = pathname.toLowerCase()
  if (!lower.startsWith('/api/admin')) return

  const user = event.context.user
  if (!user) {
    throw createApiError(401, 'AUTH_UNAUTHORIZED', '请先登录')
  }
  const role = String(user.role || '')
  // 审帖员仅允许访问社区管理子路径（归档/举报/申诉等接口内部各自校验角色与板块）
  const reviewerCommunityPath = role === 'REVIEWER' && lower.startsWith('/api/admin/community/')
  if (!['ADMIN', 'SUPER_ADMIN', 'SONG_ADMIN', 'BROADCASTER'].includes(role) && !reviewerCommunityPath) {
    throw createApiError(403, 'AUTH_FORBIDDEN', '无权访问管理接口')
  }
  // 审帖员：原先在此直接 return 会导致其社区管理动作完全不进审计日志。
  // 这里不再提前返回，让其继续走到下方的写入/审计流程；越权访问由各 community 子接口自行校验。

  const method = getMethod(event).toUpperCase()

  if (role === 'SONG_ADMIN' && !SONG_ADMIN_ALLOWED_PATTERNS.some((pattern) => pattern.test(lower))) {
    throw createApiError(403, 'AUTH_FORBIDDEN', '该接口仅系统管理员可访问')
  }
  if (role === 'BROADCASTER') {
    // 放歌员唯一被允许的写操作：标记歌曲已播放（接口内部另有「今天及以前」限制）
    const isMarkPlayed = method === 'POST' && lower === '/api/admin/songs/mark-played'
    if (!isMarkPlayed) {
      if (method !== 'GET' || !BROADCASTER_ALLOWED_PATTERNS.some((pattern) => pattern.test(lower))) {
        throw createApiError(403, 'AUTH_FORBIDDEN', '放歌员仅可查看排期相关信息')
      }
    }
  }

  // 超管专属端点（数据库运维）：ADMIN 一律拒绝，与其页面权限保持一致。
  // 位置固定在 SONG_ADMIN / BROADCASTER 白名单之后：这两个角色访问数据库接口时
  // 仍返回其既有的 AUTH_FORBIDDEN，不改变原错误语义
  if (role !== 'SUPER_ADMIN' && SUPER_ADMIN_ONLY_PATTERNS.some((pattern) => pattern.test(lower))) {
    throw createApiError(403, 'AUTH_PAGE_FORBIDDEN', '该接口仅超级管理员可访问')
  }

  // ── 角色权限（rolePages）端点级强制 ──
  // 超管在「角色权限」页配置的不只是页面可见性：可配置角色请求的路径若
  // 映射到某页面 id（ADMIN_PAGE_ROUTES），该页面必须在其生效页面内。
  // SUPER_ADMIN 直通；未映射路径不强制（保持既有角色判定）；rolePages
  // 走 60s 进程内缓存，保存配置后立即失效。判定在审计写入之前，被拒
  // 请求不产生审计记录（由登录尝试/运行日志覆盖）。
  if (role !== 'SUPER_ADMIN' && CONFIGURABLE_ROLES.includes(role as ConfigurableRole)) {
    const effective = resolveEffectivePages(role, await getRolePagesCached())
    if (effective) {
      const allowed = new Set(effective)
      const hitPages = ADMIN_PAGE_ROUTES
        .filter(([, patterns]) => patterns.some((p) => p.test(lower)))
        .map(([pid]) => pid)
      if (hitPages.length > 0 && !hitPages.some((pid) => allowed.has(pid))) {
        throw createApiError(403, 'AUTH_PAGE_FORBIDDEN', `无权访问「${hitPages.join(' / ')}」相关接口（角色权限未开通）`)
      }
    }
  }

  const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)

  // 这些社区接口自己写更详细的审计（含作者与结果），守卫不再重复记一笔
  const SELF_AUDITED_PATTERNS = [
    /^\/api\/admin\/community\/reports\/\d+\/handle$/,
    /^\/api\/admin\/community\/appeals\/\d+\/handle$/,
    /^\/api\/admin\/community\/posts\/\d+\/pin$/,
    /^\/api\/admin\/community\/review\/batch$/,
    /^\/api\/admin\/community\/archive\/\w+\/\d+\/restore$/
  ]
  if (mutating && SELF_AUDITED_PATTERNS.some((pattern) => pattern.test(lower))) return

  if (!mutating && !isAuditedGetPath(method, lower)) return

  const body = mutating ? await readAuditBody(event) : null
  let payload: AdminAuditDescriptor
  try {
    payload = await describeAdminAction(method, pathname, body)
  } catch (error: any) {
    console.error('[admin-audit] 生成动作描述失败:', error)
    payload = { action: `${method} ${lower}`, targetType: null, targetId: null, summary: `${method} ${lower}` }
  }

  // 记录发生在响应完成后，只保留真正执行成功的操作；失败请求由 LoginAttempt / 运行日志覆盖
  const finalize = () => {
    const status = event.node?.res?.statusCode || 200
    if (status >= 400) return
    void recordAdminAudit(event, payload.action, {
      targetType: payload.targetType ?? undefined,
      targetId: payload.targetId ?? undefined,
      summary: payload.summary ?? undefined
    })
  }
  const response = event.node?.res
  if (response && typeof response.once === 'function') {
    response.once('finish', finalize)
  } else {
    finalize()
  }
})
