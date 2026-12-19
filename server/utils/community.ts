/**
 * VoiceHub-Plus — 回声社区公共工具：配置、身份脱敏、禁言与权限。
 * 社区不引入独立用户体系，全部复用 VoiceHub 的 User / Song / Vote / Notification。
 */
import type { H3Event } from 'h3'
import { db } from '~/drizzle/db'
import {
  communityBoardReviewers,
  communityBoards,
  communityProfiles,
  communityViolations,
  communitySettings,
  communityTitles,
  users
} from '~/drizzle/schema'
import { and, eq, gte, sql } from 'drizzle-orm'
import { createApiError } from './apiError'
import { getRolePagesCached } from './rolePagesSettings'
import { CONFIGURABLE_ROLES, resolveEffectivePages } from '~~/types/rolePages'

import { getServerDate, getServerTimestamp } from './serverTime.ts'
export const COMMUNITY_REVIEWER_ROLE = 'REVIEWER'
export const COMMUNITY_BROADCASTER_ROLE = 'BROADCASTER'
export const COMMUNITY_POST_STATUS = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  BLOCKED: 'BLOCKED'
} as const
export const COMMUNITY_CONTENT_STATUS = COMMUNITY_POST_STATUS
export const COMMUNITY_DELETE_TYPE = {
  WITHDRAW: 'WITHDRAW',
  DELETE: 'DELETE'
} as const

/** 归档保留期：撤回/删除后 30 天物理清理 */
export const COMMUNITY_ARCHIVE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export type CommunitySettingsRow = typeof communitySettings.$inferSelect

export function isCommunityAdmin(user: any): boolean {
  return !!user && ['ADMIN', 'SUPER_ADMIN'].includes(String(user.role || ''))
}

export function isCommunityReviewer(user: any): boolean {
  if (!user) return false
  return isCommunityAdmin(user) || String(user.role || '') === COMMUNITY_REVIEWER_ROLE
}

/**
 * 发稿员（CONTRIBUTOR）豁免社区发帖/评论/传图的频率限流。
 * 只跳过限流本身：审核、查重、禁言、内容校验等仍由各端点照常执行。
 * 角色常量由主 agent 在 constants.ts 注册，这里按契约用字符串判断。
 */
export function isCommunityRateLimitExempt(user: any): boolean {
  return !!user && String(user.role || '') === 'CONTRIBUTOR'
}

/**
 * 管理端鉴权：校验当前会话是管理员/超管，并返回该用户。
 *
 * 注意：必须返回 user（与 requireCommunityReviewer 对齐）。调用方普遍写成
 * `const user = requireCommunityAdmin(event)` 并把结果当 actor 传给业务函数，
 * 若这里返回 void，actor 会是 undefined，深层 `user.id` 取属性直接 500。
 */
export function requireCommunityAdmin(event: H3Event) {
  const user = event.context.user
  if (!user) throw createApiError(401, 'AUTH_UNAUTHORIZED', '请先登录')
  if (!isCommunityAdmin(user)) {
    throw createApiError(403, 'COMMON_INSUFFICIENT_PERMISSION', '只有管理员可以执行此操作')
  }
  return user
}

export function requireCommunityReviewer(event: H3Event) {
  const user = event.context.user
  if (!user) throw createApiError(401, 'AUTH_UNAUTHORIZED', '请先登录')
  if (!isCommunityReviewer(user)) {
    throw createApiError(403, 'COMMUNITY_REVIEWER_ONLY', '只有审帖员可以执行此操作')
  }
  return user
}

/**
 * 审核端点的角色权限校验：与后台页面同一份 rolePages 配置。
 * 超管在「角色权限」页取消某审核页后，对应接口直接 403，而不是只隐藏菜单。
 * SUPER_ADMIN 直通；非可配置角色不受影响。
 */
export async function assertReviewPageAccess(
  user: any,
  pageId: 'community-review' | 'community-comment-review'
) {
  const role = String(user?.role || '')
  if (role === 'SUPER_ADMIN') return
  if (!(CONFIGURABLE_ROLES as readonly string[]).includes(role)) return
  const effective = resolveEffectivePages(role, await getRolePagesCached())
  if (!effective) return
  if (!effective.includes(pageId)) {
    throw createApiError(403, 'AUTH_PAGE_FORBIDDEN', '无权访问该审核页面（角色权限未开通）')
  }
}

export function requireCommunityUser(event: H3Event) {
  const user = event.context.user
  if (!user) throw createApiError(401, 'AUTH_UNAUTHORIZED', '请先登录')
  return user
}

/**
 * 游客占位身份：id=0 不匹配任何真实用户（DB 自增主键从 1 开始），role 为空不具任何权限。
 * 仅用于「游客可浏览」的公开只读端点，让 `${user.id}` 之类的 SQL 参数安全落到 0，
 * 使 likedByMe / 拉黑过滤 / 「自己的评论」/ 审帖板块等查询自然返回空集。
 */
export const COMMUNITY_GUEST_USER = Object.freeze({
  id: 0,
  role: '',
  name: '',
  grade: '',
  class: '',
  requirePasswordChange: false
})

/**
 * 只读端点的查看者身份：登录返回真实 user，未登录返回游客占位对象（不抛 401）。
 *
 * 使用场景：帖子列表 / 详情 / 评论列表 / 板块 / 歌曲 / 用户主页等「游客可只读」端点。
 * 调用方仍必须把可见性收紧到「APPROVED + 未删除 + 非影子封禁」，并处理
 * ensureCommunityProfile 等会写库的逻辑（对游客跳过），见 status.get.ts。
 *
 * 严禁用于任何写操作或需要真实身份的端点——那些一律使用 requireCommunityUser。
 */
export function getCommunityViewer(event: H3Event): any {
  return event.context.user || COMMUNITY_GUEST_USER
}

/** 是否为未登录游客（无登录态） */
export function isCommunityGuest(event: H3Event): boolean {
  return !event.context.user
}

/**
 * 游客（未登录）可见板块 id 集合：开启 allowGuestView 且未停用的板块。
 * 管理员按板块逐个开启（默认关闭）；列表/详情/评论等游客可读端点都用它收紧可见范围，
 * 防止「帖子在允许板块、详情直链却指向禁看板块」的绕过。板块数量很少，直接查库即可。
 */
export async function getGuestVisibleBoardIds(): Promise<number[]> {
  const rows = await db
    .select({ id: communityBoards.id })
    .from(communityBoards)
    .where(and(eq(communityBoards.isActive, true), eq(communityBoards.allowGuestView, true)))
  return rows.map((row) => row.id)
}

/** 判断板块 id 是否对游客可见；boardIds 为空时视为不可见 */
export async function isBoardGuestVisible(boardId: number): Promise<boolean> {
  if (!Number.isInteger(boardId) || boardId <= 0) return false
  const ids = await getGuestVisibleBoardIds()
  return ids.includes(boardId)
}

/** 社区配置读取（单例，缺失时自动补默认行） */
export async function getCommunitySettings(): Promise<CommunitySettingsRow> {
  const existing = await db
    .select()
    .from(communitySettings)
    .where(eq(communitySettings.id, 1))
    .limit(1)
  if (existing[0]) return existing[0]

  await db.insert(communitySettings).values({ id: 1 }).onConflictDoNothing()
  const created = await db
    .select()
    .from(communitySettings)
    .where(eq(communitySettings.id, 1))
    .limit(1)
  return created[0]!
}

/** 返回给前端的配置，绝不包含阿里云密钥 */
export function toPublicCommunitySettings(row: CommunitySettingsRow) {
  return {
    enabled: row.enabled,
    allowImages: row.allowImages,
    maxImages: row.maxImages,
    allowMultiImageBatch: row.allowMultiImageBatch,
    maxContentLength: row.maxContentLength,
    maxCommentLength: row.maxCommentLength,
    moderationEnabled: row.moderationEnabled,
    moderationConfigured: !!(row.aliyunAccessKeyId && row.aliyunAccessKeySecret),
    allowSemi: row.allowSemi,
    allowRealname: row.allowRealname,
    allowAnonymous: row.allowAnonymous,
    reviewRequired: true
  }
}

export async function requireCommunityEnabled(): Promise<CommunitySettingsRow> {
  const settings = await getCommunitySettings()
  if (!settings.enabled) {
    throw createApiError(403, 'COMMUNITY_DISABLED', '回声社区暂未开放')
  }
  return settings
}

/** 姓名脱敏：保留首字与末字，中间用 * 代替（两字姓名保留首字） */
export function maskCommunityName(name: string | null | undefined): string {
  const trimmed = String(name || '').trim()
  if (!trimmed) return '同学'
  if (trimmed.length === 1) return `${trimmed}*`
  if (trimmed.length === 2) return `${trimmed[0]}*`
  return `${trimmed[0]}${'*'.repeat(trimmed.length - 2)}${trimmed[trimmed.length - 1]}`
}

export function formatCommunityClass(grade: string | null | undefined, klass: string | null | undefined): string {
  const g = String(grade || '').trim()
  const c = String(klass || '').trim()
  if (!g && !c) return ''
  if (!c) return g
  if (c.endsWith('班')) return `${g}${c}`
  return `${g}${c}班`
}

/** 查看者上下文：用于决定社区内能看到的身份粒度 */
export type CommunityViewer = { id?: number | null; role?: string | null } | null | undefined

/** 合法显示模式；非法/缺失一律回退到最严格的 semi（半实名） */
export const COMMUNITY_NAME_MODES = ['semi', 'real', 'anon'] as const
export type CommunityNameMode = (typeof COMMUNITY_NAME_MODES)[number]

/** 收敛任意输入为合法显示模式，缺省 semi。 */
export function resolveNameMode(value: unknown): CommunityNameMode {
  return value === 'real' || value === 'anon' ? value : 'semi'
}

/**
 * 按显示模式格式化真实姓名（仅用于「其他人」视角；管理员/本人不走这里）。
 * semi=隐中间字（两字名隐第二字）、anon=只保留首字 + *、real=全名。
 */
export function formatNameByMode(name: string | null | undefined, mode: unknown): string {
  const trimmed = String(name || '').trim()
  if (!trimmed) return maskCommunityName(name)
  const resolved = resolveNameMode(mode)
  if (resolved === 'real') return trimmed
  if (resolved === 'anon') return `${Array.from(trimmed)[0]}*`
  return maskCommunityName(trimmed)
}

/** 第 4 参兼容：既可为 options 对象（含 allowReviewer / nameMode），也可直接传 nameMode 字符串。 */
type CommunityIdentityOptions =
  | { allowReviewer?: boolean; nameMode?: string | null }
  | string
  | null
  | undefined

function normalizeIdentityOptions(
  options: CommunityIdentityOptions
): { allowReviewer?: boolean; nameMode: CommunityNameMode } {
  if (typeof options === 'string') return { nameMode: resolveNameMode(options) }
  return { allowReviewer: options?.allowReviewer, nameMode: resolveNameMode(options?.nameMode) }
}

/**
 * 社区身份展示，按查看者权限分级：
 * - 管理员 / 超级管理员 / 审核场景（审帖员）/ 本人：不受显示模式影响，始终可见真实姓名
 *   （管理员与审核场景为「班级 + 全名」，本人为全名）
 * - 其他人按内容所属帖子的 nameMode：semi=脱敏名（隐中间字）、anon=首字+*、real=全名
 * 未传查看者或 nameMode 时按最严格的半实名脱敏处理，避免漏传导致真实姓名泄露。
 */
export function buildCommunityIdentity(
  user: { id?: number | null; name?: string | null; grade?: string | null; class?: string | null },
  titleName?: string | null,
  viewer?: CommunityViewer,
  options?: CommunityIdentityOptions
) {
  const opts = normalizeIdentityOptions(options)
  const className = formatCommunityClass(user.grade, user.class)
  const maskedName = maskCommunityName(user.name)
  const fullName = String(user.name || '').trim()
  // 审核队列里审帖员需要看到真实身份才能判断，故该场景下将 REVIEWER 视为可见全名者
  const staffRoles = opts.allowReviewer
    ? ['ADMIN', 'SUPER_ADMIN', 'REVIEWER']
    : ['ADMIN', 'SUPER_ADMIN']
  const viewerRole = String(viewer?.role || '')
  const isStaff = staffRoles.includes(viewerRole)
  const isSelf = !!viewer?.id && !!user.id && Number(viewer.id) === Number(user.id)

  let displayName: string
  if (isStaff) displayName = `${className}${fullName}`.trim()
  else if (isSelf) displayName = fullName
  else if (opts.nameMode === 'real') displayName = fullName
  else if (opts.nameMode === 'anon') {
    // 匿名：只保留首字并补一个 *；空姓名回退到半实名占位
    const firstChar = Array.from(fullName)[0]
    displayName = firstChar ? `${firstChar}*` : maskedName
  } else displayName = maskedName

  return {
    className: isStaff ? className : '',
    maskedName,
    title: titleName || null,
    displayName: displayName || maskedName
  }
}

export type CommunityBanState = {
  muted: boolean
  permanent: boolean
  until: Date | null
  reason: string | null
}

export function resolveCommunityBanState(
  profile:
    | { banned?: boolean | null; bannedUntil?: Date | string | null; banReason?: string | null }
    | null
    | undefined,
  now = getServerDate()
): CommunityBanState {
  if (!profile?.banned) return { muted: false, permanent: false, until: null, reason: null }
  if (profile.bannedUntil && new Date(profile.bannedUntil) <= now) {
    return { muted: false, permanent: false, until: null, reason: null }
  }
  return {
    muted: true,
    permanent: !profile.bannedUntil,
    until: profile.bannedUntil ? new Date(profile.bannedUntil) : null,
    reason: profile.banReason || null
  }
}

/** 确保社区档案存在 */
export async function ensureCommunityProfile(userId: number) {
  const existing = await db
    .select()
    .from(communityProfiles)
    .where(eq(communityProfiles.userId, userId))
    .limit(1)
  if (existing[0]) {
    // 到期禁言惰性解除，避免依赖定时任务
    const state = resolveCommunityBanState(existing[0])
    if (!state.muted && existing[0].banned) {
      await db
        .update(communityProfiles)
        .set({ banned: false, bannedUntil: null, banReason: null, updatedAt: getServerDate() })
        .where(eq(communityProfiles.userId, userId))
      return { ...existing[0], banned: false, bannedUntil: null, banReason: null }
    }
    return existing[0]
  }

  await db.insert(communityProfiles).values({ userId }).onConflictDoNothing()
  const created = await db
    .select()
    .from(communityProfiles)
    .where(eq(communityProfiles.userId, userId))
    .limit(1)
  return created[0]!
}

/** 发帖/评论前的禁言校验 */
export async function assertCommunityNotMuted(userId: number): Promise<void> {
  const profile = await ensureCommunityProfile(userId)
  const state = resolveCommunityBanState(profile)
  if (!state.muted) return
  if (state.permanent) {
    throw createApiError(403, 'COMMUNITY_BANNED_PERMANENT', '你已被永久禁言，无法发布内容')
  }
  throw createApiError(403, 'COMMUNITY_MUTED', '你当前处于禁言状态，无法发布内容', {
    until: state.until?.toISOString() || null,
    reason: state.reason
  })
}

/** 管理员返回 null（不受限）；审帖员只返回已分配板块，未分配时为空集 */
export async function getReviewableBoardIds(user: any): Promise<number[] | null> {
  // fail-closed：操作者缺失时直接拒绝，避免在 user.id 处抛 TypeError 变成 500，
  // 也绝不能把它当作“管理员无限制”放行
  if (!user || user.id == null) {
    throw createApiError(401, 'AUTH_UNAUTHORIZED', '请先登录')
  }
  if (isCommunityAdmin(user)) return null
  const { communityBoardReviewers } = await import('~/drizzle/schema')
  const rows = await db
    .select({ boardId: communityBoardReviewers.boardId })
    .from(communityBoardReviewers)
    .where(eq(communityBoardReviewers.userId, user.id))
  return rows.map((row) => row.boardId)
}

/** 审帖员只能操作被分配板块；管理员无限制 */
export async function assertCommunityBoardAccess(user: any, boardId: number): Promise<void> {
  const scopedBoardIds = await getReviewableBoardIds(user)
  if (scopedBoardIds && !scopedBoardIds.includes(boardId)) {
    throw createApiError(403, 'COMMUNITY_REVIEW_BOARD_FORBIDDEN', '你没有被分配到该板块')
  }
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

/**
 * 审核驳回后的违规计数与自动禁言。
 * 帖子与评论共用，必须在事务内调用。
 */
export async function applyCommunityViolation(
  tx: any,
  authorId: number,
  options: { sourceType?: 'POST' | 'COMMENT'; sourceId?: number; reason?: string } = {}
) {
  await tx.insert(communityProfiles).values({ userId: authorId }).onConflictDoNothing()

  // 违规按「近 30 天」滚动统计：先落一条违规记录，再回算窗口内数量，
  // 历史违规超过 30 天后自动不再计入，不会永久累计。
  await tx.insert(communityViolations).values({
    userId: authorId,
    sourceType: options.sourceType ?? null,
    sourceId: options.sourceId ?? null,
    reason: options.reason ?? null
  })
  const since = new Date(getServerTimestamp() - THIRTY_DAYS_MS)
  const [{ value: rollingCount }] = await tx
    .select({ value: sql<number>`count(*)::int` })
    .from(communityViolations)
    .where(
      and(
        eq(communityViolations.userId, authorId),
        gte(communityViolations.createdAt, since)
      )
    )
  const [profile] = await tx
    .update(communityProfiles)
    .set({
      violationCount: Number(rollingCount || 0),
      updatedAt: getServerDate()
    })
    .where(eq(communityProfiles.userId, authorId))
    .returning()

  const violationCount = Number(profile?.violationCount || 0)
  const currentState = resolveCommunityBanState(profile)
  let banned = profile?.banned ?? false
  let bannedUntil = profile?.bannedUntil ?? null
  let banReason = profile?.banReason ?? null

  if (violationCount >= 6) {
    banned = true
    bannedUntil = null
    banReason = `近 30 天累计 ${violationCount} 次违规，永久禁言`
  } else if (violationCount >= 3 && !currentState.muted) {
    banned = true
    bannedUntil = new Date(getServerTimestamp() + THIRTY_DAYS_MS)
    banReason = `近 30 天累计 ${violationCount} 次违规，禁言 30 天`
  }

  if (banned !== profile?.banned || bannedUntil !== profile?.bannedUntil) {
    await tx
      .update(communityProfiles)
      .set({ banned, bannedUntil, banReason, updatedAt: getServerDate() })
      .where(eq(communityProfiles.userId, authorId))
  }

  return { violationCount, banned, bannedUntil, banReason }
}

export function formatCommunityMuteNotice(violationCount: number): string {
  if (violationCount >= 6) return '你的账号已被永久禁言（近 30 天违规次数达到上限）。'
  if (violationCount >= 3) return '你已被禁言 30 天（近 30 天违规次数达到 3 次）。'
  return ''
}

/** 带称号的用户身份（用于评论等单条场景） */
export async function getCommunityUserIdentity(userId: number) {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      grade: users.grade,
      class: users.class,
      titleName: communityTitles.name
    })
    .from(users)
    .leftJoin(communityProfiles, eq(communityProfiles.userId, users.id))
    .leftJoin(communityTitles, eq(communityTitles.id, communityProfiles.equippedTitleId))
    .where(eq(users.id, userId))
    .limit(1)
  const row = rows[0]
  if (!row) return null
  return { id: row.id, ...buildCommunityIdentity(row, row.titleName) }
}

export async function getBoardOrThrow(boardId: number) {
  const rows = await db
    .select()
    .from(communityBoards)
    .where(eq(communityBoards.id, boardId))
    .limit(1)
  const board = rows[0]
  if (!board) throw createApiError(404, 'COMMUNITY_BOARD_NOT_FOUND', '板块不存在')
  return board
}

