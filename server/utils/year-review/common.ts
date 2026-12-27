import { db } from '~/drizzle/db'
import { songs, songTypeCache, votes } from '~/drizzle/schema'
import { and, asc, gte, inArray, lt, sql } from 'drizzle-orm'
import { getBeijingDateString } from '~/utils/timeUtils'
import { getServerDate, getServerTimestamp } from '~~/server/utils/serverTime'
import { createApiError } from '~~/server/utils/apiError'
import { SERVER_ERROR_CODES } from '~~/server/config/constants'
import { resolveSongTypes } from '~~/server/utils/song-type-resolver'
import type { YearReviewRange } from '~~/types/year-review'
import { parseYearParam, yearBounds } from './pure'

/** 可查询的年份范围：下限为首条投稿所在年份，上限为北京当前年 */
export const resolveYearRange = async (): Promise<YearReviewRange> => {
  const maxYear = Number(getBeijingDateString().slice(0, 4))
  const earliest = await db
    .select({ createdAt: songs.createdAt })
    .from(songs)
    .orderBy(asc(songs.createdAt))
    .limit(1)
  const createdAt = earliest[0]?.createdAt
  if (!createdAt) return { minYear: maxYear, maxYear }
  const minYear = Number(getBeijingDateString(createdAt).slice(0, 4))
  return { minYear: Math.min(minYear, maxYear), maxYear }
}

/** 校验并解析 year 查询参数；缺省取北京当前年 */
export const resolveYear = (raw: unknown, range: YearReviewRange): number => {
  const year = parseYearParam(raw, range)
  if (year === null) {
    const text = String(raw ?? '').trim()
    if (!/^\d{4}$/.test(text)) {
      throw createApiError(400, SERVER_ERROR_CODES.COMMON_INVALID_PARAMS, '年份格式不正确')
    }
    throw createApiError(
      400,
      SERVER_ERROR_CODES.YEAR_REVIEW_YEAR_OUT_OF_RANGE,
      '年份超出可查询范围',
      { params: [String(range.minYear), String(range.maxYear)] }
    )
  }
  return year
}

export interface SongTypeRef {
  musicPlatform: string | null
  musicId: string | null
}

/** 曲风解析的现查上限与时间预算：外部接口有频率限制，超出预算即放弃，报告不阻塞 */
const GENRE_LOOKUP_LIMIT = 40
const GENRE_LOOKUP_BUDGET_MS = 6000

/**
 * 读取一批投稿的曲风：命中 SongTypeCache 直接返回，未命中的现查后回写。
 * resolveSongTypes 只支持网易云与 QQ；解析失败返回 null 且不写缓存，避免把接口抖动固化成空曲风。
 */
export const loadSongGenres = async (rows: readonly SongTypeRef[]): Promise<Map<string, string[]>> => {
  const refs = new Map<string, { platform: string; id: string }>()
  for (const row of rows) {
    const platform = String(row.musicPlatform || '').trim()
    const id = String(row.musicId || '').trim()
    if (!id || (platform !== 'netease' && platform !== 'tencent')) continue
    refs.set(`${platform}:${id}`, { platform, id })
  }
  const result = new Map<string, string[]>()
  if (!refs.size) return result

  const entries = [...refs.entries()]
  const cached = await db
    .select()
    .from(songTypeCache)
    .where(
      inArray(
        songTypeCache.musicId,
        entries.map(([, value]) => value.id)
      )
    )
  const cachedKeys = new Set<string>()
  for (const row of cached) {
    const key = `${row.musicPlatform}:${row.musicId}`
    if (!refs.has(key)) continue
    cachedKeys.add(key)
    result.set(key, Array.isArray(row.genres) ? row.genres : [])
  }

  const deadline = getServerTimestamp() + GENRE_LOOKUP_BUDGET_MS
  let lookups = 0
  for (const [key, { platform, id }] of entries) {
    if (cachedKeys.has(key)) continue
    if (lookups >= GENRE_LOOKUP_LIMIT || getServerTimestamp() >= deadline) break
    lookups++
    let resolved: Awaited<ReturnType<typeof resolveSongTypes>> = null
    try {
      resolved = await resolveSongTypes(platform, id)
    } catch (error) {
      console.warn('[YearReview] 曲风解析失败:', (error as any)?.message || error)
    }
    if (!resolved) continue
    result.set(key, resolved.genres)
    try {
      await db
        .insert(songTypeCache)
        .values({
          musicPlatform: platform,
          musicId: id,
          languages: resolved.languages,
          genres: resolved.genres,
          createdAt: getServerDate(),
          updatedAt: getServerDate()
        })
        .onConflictDoUpdate({
          target: [songTypeCache.musicPlatform, songTypeCache.musicId],
          set: {
            languages: resolved.languages,
            genres: resolved.genres,
            updatedAt: getServerDate()
          }
        })
    } catch (error) {
      console.warn('[YearReview] 曲风缓存写入失败:', (error as any)?.message || error)
    }
  }

  return result
}

/** 全站某年各用户的点歌天数分布，供个人报告的「超过了 X% 的用户」使用；结果由调用方缓存 */
export const loadActiveDaysDistribution = async (year: number): Promise<number[]> => {
  const { start, end } = yearBounds(year)
  const rows = await db
    .select({ createdAt: songs.createdAt, requesterId: songs.requesterId })
    .from(songs)
    .where(and(gte(songs.createdAt, start), lt(songs.createdAt, end)))

  const perUser = new Map<number, Set<string>>()
  for (const row of rows) {
    if (!row.createdAt) continue
    const day = getBeijingDateString(row.createdAt)
    const bucket = perUser.get(row.requesterId)
    if (bucket) bucket.add(day)
    else perUser.set(row.requesterId, new Set([day]))
  }
  return [...perUser.values()].map((set) => set.size)
}

/** 某年活跃用户数：有点歌或投票行为的去重用户 */
export const countActiveUsers = async (year: number): Promise<number> => {
  const { start, end } = yearBounds(year)
  const rows = await db.execute(sql`
    SELECT count(*)::int AS count FROM (
      SELECT "requesterId" AS uid FROM "Song"
        WHERE "createdAt" >= ${start.toISOString()} AND "createdAt" < ${end.toISOString()}
      UNION
      SELECT "userId" AS uid FROM "Vote"
        WHERE "createdAt" >= ${start.toISOString()} AND "createdAt" < ${end.toISOString()}
    ) t
  `)
  return Number((rows as any[])[0]?.count ?? 0)
}

/** 某年投票总量与投票人数 */
export const countVotes = async (year: number): Promise<{ total: number; voters: number }> => {
  const { start, end } = yearBounds(year)
  const rows = await db
    .select({
      total: sql<number>`count(*)::int`,
      voters: sql<number>`count(distinct ${votes.userId})::int`
    })
    .from(votes)
    .where(and(gte(votes.createdAt, start), lt(votes.createdAt, end)))
  return {
    total: Number(rows[0]?.total ?? 0),
    voters: Number(rows[0]?.voters ?? 0)
  }
}
