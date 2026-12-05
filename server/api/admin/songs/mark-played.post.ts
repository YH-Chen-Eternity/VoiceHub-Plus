import { db } from '~/drizzle/db'
import { z } from 'zod'
import { songs, schedules } from '~/drizzle/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { getBeijingEndOfDay } from '~/utils/timeUtils'
import { updateSongPlayed, notifySongsPlayed } from '~~/server/services/songPlayedService'
import { recordAdminAudit } from '~~/server/utils/admin-audit'

// Plus 规则：撤回已播放仅管理员/歌曲管理员可执行；放歌员与歌曲管理员只能标记今天及以前排期的歌曲
const UNMARK_ROLES = ['ADMIN', 'SUPER_ADMIN', 'SONG_ADMIN']
const SCHEDULE_GUARDED_ROLES = ['SONG_ADMIN', 'BROADCASTER']

const markPlayedSchema = z.object({
  songId: z.number().optional(),
  songIds: z.array(z.number()).max(100, '批量操作单次最多支持 100 首歌曲').optional(),
  unmark: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const validatedDataResult = markPlayedSchema.safeParse(body)

  if (!validatedDataResult.success) {
    throw createError({
      statusCode: 400,
      message: validatedDataResult.error.issues[0]?.message || '请求参数无效'
    })
  }

  const validatedData = validatedDataResult.data

  const songIds = Array.from(
    new Set([
      ...(validatedData.songId !== undefined ? [validatedData.songId] : []),
      ...(validatedData.songIds || [])
    ])
  )

  if (songIds.length === 0) {
    throw createError({
      statusCode: 400,
      message: '歌曲ID列表不能为空'
    })
  }

  // 撤回已播放
  const isUnmark = validatedData.unmark === true

  const operator = event.context.user
  if (isUnmark && operator && !UNMARK_ROLES.includes(operator.role)) {
    throw createError({
      statusCode: 403,
      message: '只有管理员可以取消歌曲的已播放状态'
    })
  }

  // 广播站（SONG_ADMIN）与放歌员（BROADCASTER）只能标记「今天及以前」排期的歌曲：
  // 排期在明天及以后的歌曲须等到当天才能标播放，避免提前把未播出场次标成已播。
  // ADMIN / SUPER_ADMIN 不受此限制（可修正误排期）。
  let allowedSongIds = songIds
  let skippedBySchedule = 0
  if (!isUnmark && operator && SCHEDULE_GUARDED_ROLES.includes(operator.role)) {
    const earliestSchedules = await db
      .select({
        songId: schedules.songId,
        firstPlayDate: sql<Date | string | null>`min(${schedules.playDate})`
      })
      .from(schedules)
      .where(and(inArray(schedules.songId, songIds), eq(schedules.isDraft, false)))
      .groupBy(schedules.songId)

    const endOfToday = getBeijingEndOfDay().getTime()
    const futureSongIds = new Set(
      earliestSchedules
        .filter((row) => {
          if (!row.firstPlayDate) return false
          const playTime = new Date(row.firstPlayDate).getTime()
          return Number.isFinite(playTime) && playTime > endOfToday
        })
        .map((row) => row.songId)
    )

    if (futureSongIds.size > 0) {
      allowedSongIds = songIds.filter((id) => !futureSongIds.has(id))
      skippedBySchedule = songIds.length - allowedSongIds.length

      if (allowedSongIds.length === 0) {
        throw createError({
          statusCode: 400,
          message: '广播站只能标记今天及以前排期的歌曲，所选歌曲的排期尚未到播放日期'
        })
      }
    }
  }

  const operatorId = Number(operator?.id || event.context.apiKey?.createdByUserId)
  const updatedSongIds = await db.transaction(tx => updateSongPlayed(tx, allowedSongIds, operatorId, isUnmark))
  if (!isUnmark) notifySongsPlayed(event, updatedSongIds)

  await recordAdminAudit(event, isUnmark ? 'song.unmark-played' : 'song.mark-played', {
    targetType: 'song',
    targetId: `batch:${updatedSongIds.length}`,
    summary: { count: updatedSongIds.length, songIds: updatedSongIds }
  })

  const baseMessage = isUnmark ? '歌曲已成功撤回已播放状态' : '歌曲已成功标记为已播放'

  return {
    message:
      skippedBySchedule > 0
        ? `${baseMessage}；另有 ${skippedBySchedule} 首歌曲排期在今天之后已跳过（广播站只能标记今天及以前排期的歌曲）`
        : baseMessage,
    count: updatedSongIds.length,
    skipped: skippedBySchedule,
    updatedSongIds: updatedSongIds
  }
})
