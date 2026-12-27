import { createHash, randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import { db } from '~/drizzle/db'
import { yearReviewShares } from '~/drizzle/schema'
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm'
import { formatDateTime } from '~/utils/timeUtils'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { getServerDate, getServerTimestamp } from '~~/server/utils/serverTime'
import { getRequestOrigin } from '~~/server/utils/request-utils'
import type {
  PersonalYearReview,
  SystemYearReview,
  YearReviewShareItem
} from '~~/types/year-review'
import { resolveYearRange } from './common'
import { sharePath } from './pure'
import { getPersonalYearReview } from './personal'
import { getSystemYearReview } from './system'

/** 分享链接有效期 */
const SHARE_TTL_DAYS = 30
/** 每个用户同一范围同时有效的分享链接上限，超出须先撤销 */
const MAX_ACTIVE_SHARES = 5
/** 浏览计数的写库节流：同一链接每 5 分钟最多写一次，避免公开页被刷成写放大 */
const VIEW_COUNT_INTERVAL_MS = 5 * 60 * 1000
/** 节流戳条目上限，超出后整体清空重建 */
const VIEW_WRITE_TRACK_LIMIT = 2000
/** 过期记录的保留期，超过后由生成流程顺带清理 */
const EXPIRED_RETENTION_MS = 7 * 86400000

const lastViewWrite = new Map<string, number>()

// uuid 列按此格式解析；放行畸形值会让数据库抛 22P02 而不是返回 400
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

const toShareItem = (
  row: typeof yearReviewShares.$inferSelect,
  origin: string,
  token?: string
): YearReviewShareItem => ({
  id: row.id,
  scope: row.scope as 'USER' | 'SYSTEM',
  year: row.year,
  // 明文 token 只在生成时返回一次，库里只存 sha256，因此列表页不回链接
  url: token ? `${origin}${sharePath(token)}` : null,
  hideIdentity: row.hideIdentity,
  viewCount: row.viewCount,
  createdAt: formatDateTime(row.createdAt),
  expiresAt: formatDateTime(row.expiresAt),
  revoked: Boolean(row.revokedAt)
})

/** 读取分享：token 只存 sha256，命中后校验撤销与过期 */
export const loadShareByToken = async (token: string) => {
  const rows = await db
    .select()
    .from(yearReviewShares)
    .where(eq(yearReviewShares.tokenHash, hashToken(token)))
    .limit(1)
  const row = rows[0]
  if (!row) {
    throw createApiError(404, SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_NOT_FOUND, '分享链接不存在')
  }
  if (row.revokedAt || row.expiresAt.getTime() <= getServerDate().getTime()) {
    throw createApiError(410, SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_EXPIRED, '分享链接已失效')
  }
  return row
}

/** 写入浏览计数的节流戳；容量超限时清空重建，避免按分享 id 无限增长 */
const markViewWrite = (shareId: string, now: number): boolean => {
  if (now - (lastViewWrite.get(shareId) ?? 0) < VIEW_COUNT_INTERVAL_MS) return false
  if (lastViewWrite.size >= VIEW_WRITE_TRACK_LIMIT) lastViewWrite.clear()
  lastViewWrite.set(shareId, now)
  return true
}

/** 公开页读快照；浏览计数按链接节流后写库 */
export const readShareByToken = async (token: string) => {
  const row = await loadShareByToken(token)
  if (markViewWrite(row.id, getServerTimestamp())) {
    void db
      .update(yearReviewShares)
      .set({ viewCount: sql`${yearReviewShares.viewCount} + 1` })
      .where(eq(yearReviewShares.id, row.id))
      .catch((error) => console.warn('[YearReview] 浏览计数写入失败:', error?.message || error))
  }
  return row
}

/** hideIdentity 时抹掉昵称与头像，公开页只出匿名聚合 */
export const sanitizePayload = <T extends PersonalYearReview | SystemYearReview>(
  payload: T,
  scope: 'USER' | 'SYSTEM',
  hideIdentity: boolean
): T => {
  if (scope !== 'USER' || !hideIdentity) return payload
  const personal = payload as PersonalYearReview
  return { ...personal, user: { name: '', avatar: null } } as T
}

/** 列出本人已生成的分享；系统报告仅超管可见 */
export const listOwnShares = async (
  event: H3Event,
  userId: number,
  isSuperAdmin: boolean
): Promise<YearReviewShareItem[]> => {
  const origin = getRequestOrigin(event)
  const rows = await db
    .select()
    .from(yearReviewShares)
    .where(
      isSuperAdmin
        ? eq(yearReviewShares.createdBy, userId)
        : and(eq(yearReviewShares.createdBy, userId), eq(yearReviewShares.scope, 'USER'))
    )
    .orderBy(desc(yearReviewShares.createdAt))
    .limit(20)
  return rows.map((row) => toShareItem(row, origin))
}

export interface CreateShareInput {
  scope: 'USER' | 'SYSTEM'
  year: number
  hideIdentity: boolean
  userId: number
  isSuperAdmin: boolean
}

/** 生成分享链接：明文 token 只此一次返回，库里只存 sha256 */
export const createShare = async (event: H3Event, input: CreateShareInput) => {
  if (input.scope === 'SYSTEM' && !input.isSuperAdmin) {
    throw createApiError(403, SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_FORBIDDEN, '无权分享系统年度报告')
  }

  const now = getServerDate()
  const activeRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(yearReviewShares)
    .where(
      and(
        eq(yearReviewShares.createdBy, input.userId),
        eq(yearReviewShares.scope, input.scope),
        isNull(yearReviewShares.revokedAt),
        gt(yearReviewShares.expiresAt, now)
      )
    )
  if (Number(activeRows[0]?.count ?? 0) >= MAX_ACTIVE_SHARES) {
    throw createApiError(
      429,
      SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_LIMIT_REACHED,
      '分享链接数量已达上限，请先撤销旧的链接'
    )
  }

  const range = await resolveYearRange()
  const token = randomBytes(32).toString('hex')
  const expiresAt = new Date(now.getTime() + SHARE_TTL_DAYS * 86400000)

  // 分享快照在生成时固定，公开页不再重算；个人报告按 hideIdentity 脱敏后落库
  const snapshot =
    input.scope === 'USER'
      ? sanitizePayload(
          await getPersonalYearReview(input.userId, input.year, range),
          'USER',
          input.hideIdentity
        )
      : await getSystemYearReview(input.year, range)

  const [row] = await db
    .insert(yearReviewShares)
    .values({
      tokenHash: hashToken(token),
      scope: input.scope,
      userId: input.scope === 'USER' ? input.userId : null,
      year: input.year,
      hideIdentity: input.hideIdentity,
      payload: snapshot as any,
      createdBy: input.userId,
      createdAt: now,
      expiresAt
    })
    .returning()

  // 顺带清理过期记录，避免表无限增长
  void db
    .delete(yearReviewShares)
    .where(lt(yearReviewShares.expiresAt, new Date(now.getTime() - EXPIRED_RETENTION_MS)))
    .catch(() => {})

  return { item: toShareItem(row, getRequestOrigin(event), token), token }
}

/** 撤销分享：仅创建者可撤，系统报告需超管 */
export const revokeShare = async (id: string, userId: number, isSuperAdmin: boolean) => {
  if (!UUID_PATTERN.test(id)) {
    throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '分享 ID 格式不正确')
  }
  const rows = await db.select().from(yearReviewShares).where(eq(yearReviewShares.id, id)).limit(1)
  const row = rows[0]
  if (!row) {
    throw createApiError(404, SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_NOT_FOUND, '分享链接不存在')
  }
  if (row.createdBy !== userId || (row.scope === 'SYSTEM' && !isSuperAdmin)) {
    throw createApiError(403, SERVER_ERROR_CODES.YEAR_REVIEW_SHARE_FORBIDDEN, '无权操作该分享链接')
  }
  await db
    .update(yearReviewShares)
    .set({ revokedAt: getServerDate() })
    .where(eq(yearReviewShares.id, id))
  return { success: true }
}
