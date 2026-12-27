import { db } from '~/drizzle/db'
import {
  announcements,
  broadcastStarts,
  cardCodeAssignments,
  cardCodeRedeemLogs,
  communityAppeals,
  communityCommentLikes,
  communityComments,
  communityPostLikes,
  communityPosts,
  communityReports,
  communityResonance,
  communityUserTitles,
  communityViolations,
  musicSourcePlugins,
  musicSourcePluginRevisions,
  nameChangeRequests,
  notifications,
  opsBoardOnlineSamples,
  playTimes,
  schedules,
  songCollaborators,
  songReplayRequests,
  songs,
  storageFiles,
  users,
  votes
} from '~/drizzle/schema'
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, notInArray, sql } from 'drizzle-orm'
import { formatDateTime, getBeijingDateString } from '~/utils/timeUtils'
import { getServerTimestamp } from '~~/server/utils/serverTime'
import { getSiteTitle } from '~~/server/utils/siteUtils'
import type {
  NamedValue,
  SystemSemesterRow,
  SystemTopSong,
  SystemYearReview
} from '~~/types/year-review'
import { countActiveUsers, countVotes } from './common'
import { asOfMonthDay, percent, yearBounds } from './pure'
import { createKeyedTtlCache } from './cache'

const REPORT_TTL_MS = 10 * 60 * 1000
const reportCache = createKeyedTtlCache<SystemYearReview>(REPORT_TTL_MS, 6)

const countOf = async (table: any, where: any): Promise<number> => {
  const rows = await db.select({ count: sql<number>`count(*)::int` }).from(table).where(where)
  return Number(rows[0]?.count ?? 0)
}

// 用户规模口径与站内其他统计一致：待审核、已拒绝、已注销、已合并、待注销都不计入
const USER_STATUS_EXCLUDED = ['pending', 'rejected', 'withdrawn', 'merged', 'pending_deletion']

/** 12 个月分桶按北京时间在 JS 里做，不在 SQL 里做时区运算 */
const bucketByMonth = (dates: readonly Date[]): number[] => {
  const months = new Array(12).fill(0) as number[]
  for (const date of dates) {
    if (!date) continue
    months[Number(getBeijingDateString(date).slice(5, 7)) - 1]++
  }
  return months
}

const topNamed = (counts: Map<string, number>, limit: number): NamedValue[] =>
  [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .slice(0, limit)
    .map(([name, value]) => ({ name, value }))

/** date 列的年份边界：按北京日期串比较，避免 timestamp 与 date 混用 */
const dateRange = (year: number) => ({ start: `${year}-01-01`, end: `${year + 1}-01-01` })

const emptyReport = (
  year: number,
  range: { minYear: number; maxYear: number },
  siteTitle: string,
  totalUsers: number
): SystemYearReview => ({
  year,
  range,
  empty: true,
  siteTitle,
  asOf: asOfMonthDay(year, range.maxYear),
  songs: { total: 0, played: 0, pending: 0, playedRate: 0, dailyAverage: 0, peakDay: null },
  months: { requests: new Array(12).fill(0), played: new Array(12).fill(0) },
  users: { total: totalUsers, newUsers: 0, activeUsers: 0, byGrade: [] },
  votes: { total: 0, voters: 0, topSongVotes: 0 },
  topArtists: [],
  topSongs: [],
  platforms: [],
  schedule: { count: 0, openDays: 0, totalSeconds: 0, slots: [] },
  semesters: [],
  replay: { total: 0, approved: 0, rate: 0 },
  collab: { total: 0 },
  cardCodes: { assigned: 0, redeemed: 0, recycled: 0, failed: 0 },
  community: {
    posts: 0, comments: 0, likes: 0, approved: 0, submitted: 0,
    reports: 0, appeals: 0, violations: 0, titles: 0, resonance: 0
  },
  ops: { announcements: 0, nameChanges: 0 },
  source: { plugins: 0, enabled: 0, revisions: 0 },
  storage: { files: 0, sizeBytes: 0 },
  notifications: { sent: 0, read: 0 },
  onlinePeak: null,
  prev: null
})

const buildSystemReport = async (
  year: number,
  range: { minYear: number; maxYear: number }
): Promise<SystemYearReview> => {
  const { start, end } = yearBounds(year)
  const days = dateRange(year)
  const siteTitle = await getSiteTitle()

  const [songRows, voteStats, activeUsers, newUsers, totalUsers] = await Promise.all([
    db
      .select({
        id: songs.id,
        title: songs.title,
        artist: songs.artist,
        cover: songs.cover,
        createdAt: songs.createdAt,
        played: songs.played,
        semester: songs.semester,
        musicPlatform: songs.musicPlatform,
        durationSeconds: songs.durationSeconds
      })
      .from(songs)
      .where(and(gte(songs.createdAt, start), lt(songs.createdAt, end))),
    countVotes(year),
    countActiveUsers(year),
    countOf(
      users,
      and(
        gte(users.createdAt, start),
        lt(users.createdAt, end),
        notInArray(users.status, USER_STATUS_EXCLUDED)
      )
    ),
    countOf(users, notInArray(users.status, USER_STATUS_EXCLUDED))
  ])

  const total = songRows.length
  if (total === 0 && newUsers === 0 && voteStats.total === 0) {
    return emptyReport(year, range, siteTitle, totalUsers)
  }

  const playedRows = songRows.filter((row) => row.played)
  const played = playedRows.length

  const gradeRows = await db
    .select({ grade: users.grade, count: sql<number>`count(*)::int` })
    .from(users)
    .where(
      and(
        isNotNull(users.grade),
        ne(users.grade, ''),
        notInArray(users.status, USER_STATUS_EXCLUDED)
      )
    )
    .groupBy(users.grade)

  // 投稿峰值日：北京日期分桶后取最大值
  const perDay = new Map<string, number>()
  for (const row of songRows) {
    const day = getBeijingDateString(row.createdAt)
    perDay.set(day, (perDay.get(day) ?? 0) + 1)
  }
  const peakEntry = [...perDay.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]

  const artistCounts = new Map<string, number>()
  const platformCounts = new Map<string, number>()
  const semesterCounts = new Map<string, { requests: number; played: number }>()
  for (const row of songRows) {
    artistCounts.set(row.artist, (artistCounts.get(row.artist) ?? 0) + 1)
    const platform = String(row.musicPlatform || '').trim() || 'other'
    platformCounts.set(platform, (platformCounts.get(platform) ?? 0) + 1)
    const semester = String(row.semester || '').trim() || '未分类'
    const bucket = semesterCounts.get(semester) ?? { requests: 0, played: 0 }
    bucket.requests++
    if (row.played) bucket.played++
    semesterCounts.set(semester, bucket)
  }

  // 得票 Top 5：按年过滤后按 songId 聚合，再回表取歌曲信息
  const topVoteRows = await db
    .select({ songId: votes.songId, count: sql<number>`count(*)::int` })
    .from(votes)
    .where(and(gte(votes.createdAt, start), lt(votes.createdAt, end)))
    .groupBy(votes.songId)
    .orderBy(desc(sql`count(*)`))
    .limit(5)
  const topSongIds = topVoteRows.map((row) => row.songId)
  const [topSongRows, replayRows] = await Promise.all([
    topSongIds.length
      ? db
          .select({ id: songs.id, title: songs.title, artist: songs.artist, cover: songs.cover })
          .from(songs)
          .where(inArray(songs.id, topSongIds))
      : Promise.resolve([]),
    topSongIds.length
      ? db
          .select({ songId: songReplayRequests.songId, count: sql<number>`count(*)::int` })
          .from(songReplayRequests)
          .where(
            and(
              inArray(songReplayRequests.songId, topSongIds),
              gte(songReplayRequests.createdAt, start),
              lt(songReplayRequests.createdAt, end)
            )
          )
          .groupBy(songReplayRequests.songId)
      : Promise.resolve([])
  ])
  const replaysBySong = new Map(replayRows.map((row) => [row.songId, Number(row.count)]))
  const songById = new Map(topSongRows.map((row) => [row.id, row]))
  const topSongs: SystemTopSong[] = topVoteRows
    .map((row) => {
      const song = songById.get(row.songId)
      if (!song) return null
      return {
        title: song.title,
        artist: song.artist,
        cover: song.cover,
        votes: Number(row.count),
        replays: replaysBySong.get(row.songId) ?? 0
      }
    })
    .filter((item): item is SystemTopSong => item !== null)

  // 排期与播出：schedule.playDate 是 timestamp，broadcastStarts.playDate 是 date
  const [scheduleRows, openDayRows, slotRows, playTimeRows] = await Promise.all([
    db
      .select({ songId: schedules.songId })
      .from(schedules)
      .where(
        and(
          eq(schedules.isDraft, false),
          gte(schedules.playDate, start),
          lt(schedules.playDate, end)
        )
      ),
    db
      .select({ playDate: broadcastStarts.playDate })
      .from(broadcastStarts)
      .where(and(gte(broadcastStarts.playDate, days.start), lt(broadcastStarts.playDate, days.end))),
    db
      .select({ playTimeId: schedules.playTimeId, count: sql<number>`count(*)::int` })
      .from(schedules)
      .where(
        and(
          eq(schedules.isDraft, false),
          gte(schedules.playDate, start),
          lt(schedules.playDate, end)
        )
      )
      .groupBy(schedules.playTimeId),
    db.select({ id: playTimes.id, name: playTimes.name }).from(playTimes)
  ])
  const durationBySong = new Map(songRows.map((row) => [row.id, Number(row.durationSeconds) || 0]))
  const totalSeconds = scheduleRows.reduce((sum, row) => sum + (durationBySong.get(row.songId) ?? 0), 0)
  const playTimeNames = new Map(playTimeRows.map((row) => [row.id, row.name]))
  const slotCounts = new Map<string, number>()
  for (const row of slotRows) {
    const name = row.playTimeId ? (playTimeNames.get(row.playTimeId) ?? `#${row.playTimeId}`) : '未指定时段'
    slotCounts.set(name, (slotCounts.get(name) ?? 0) + Number(row.count))
  }

  const semesters: SystemSemesterRow[] = [...semesterCounts.entries()]
    .map(([name, bucket]) => ({
      name,
      requests: bucket.requests,
      played: bucket.played,
      playedRate: percent(bucket.played, bucket.requests)
    }))
    .sort((a, b) => b.requests - a.requests)

  const inYear = (column: any) => and(gte(column, start), lt(column, end))

  const [
    replayTotal,
    replayApproved,
    collabTotal,
    cardAssigned,
    cardRecycled,
    cardFailed,
    cardRedeemed,
    posts,
    comments,
    postLikes,
    commentLikes,
    approvedPosts,
    approvedComments,
    reports,
    appeals,
    violations,
    titles,
    resonance,
    announcementCount,
    nameChangeCount,
    pluginRows,
    revisionCount,
    storageRows,
    storageCount,
    notificationRows,
    peakRows
  ] = await Promise.all([
    countOf(songReplayRequests, inYear(songReplayRequests.createdAt)),
    countOf(
      songReplayRequests,
      and(inYear(songReplayRequests.createdAt), eq(songReplayRequests.status, 'FULFILLED'))
    ),
    countOf(
      songCollaborators,
      and(inYear(songCollaborators.createdAt), eq(songCollaborators.status, 'ACCEPTED'))
    ),
    countOf(cardCodeAssignments, inYear(cardCodeAssignments.assignedAt)),
    countOf(
      cardCodeAssignments,
      and(inYear(cardCodeAssignments.assignedAt), eq(cardCodeAssignments.status, 'RECYCLED'))
    ),
    countOf(
      cardCodeAssignments,
      and(inYear(cardCodeAssignments.assignedAt), eq(cardCodeAssignments.status, 'FAILED'))
    ),
    countOf(cardCodeRedeemLogs, inYear(cardCodeRedeemLogs.redeemedAt)),
    countOf(communityPosts, inYear(communityPosts.createdAt)),
    countOf(communityComments, inYear(communityComments.createdAt)),
    countOf(communityPostLikes, inYear(communityPostLikes.createdAt)),
    countOf(communityCommentLikes, inYear(communityCommentLikes.createdAt)),
    countOf(communityPosts, and(inYear(communityPosts.createdAt), eq(communityPosts.status, 'APPROVED'))),
    countOf(communityComments, and(inYear(communityComments.createdAt), eq(communityComments.status, 'APPROVED'))),
    countOf(communityReports, inYear(communityReports.createdAt)),
    countOf(communityAppeals, inYear(communityAppeals.createdAt)),
    countOf(communityViolations, inYear(communityViolations.createdAt)),
    countOf(communityUserTitles, inYear(communityUserTitles.grantedAt)),
    countOf(communityResonance, inYear(communityResonance.createdAt)),
    countOf(announcements, inYear(announcements.createdAt)),
    countOf(nameChangeRequests, inYear(nameChangeRequests.createdAt)),
    db
      .select({ enabled: musicSourcePlugins.enabled })
      .from(musicSourcePlugins)
      .where(isNull(musicSourcePlugins.deletedAt)),
    countOf(musicSourcePluginRevisions, inYear(musicSourcePluginRevisions.createdAt)),
    db
      .select({ size: sql<string>`coalesce(sum(${storageFiles.size}), 0)::text` })
      .from(storageFiles)
      .where(inYear(storageFiles.createdAt)),
    countOf(storageFiles, inYear(storageFiles.createdAt)),
    db
      .select({
        sent: sql<number>`count(*)::int`,
        read: sql<number>`count(*) filter (where ${notifications.read})::int`
      })
      .from(notifications)
      .where(inYear(notifications.createdAt)),
    db
      .select({ bucketAt: opsBoardOnlineSamples.bucketAt, online: opsBoardOnlineSamples.online })
      .from(opsBoardOnlineSamples)
      .where(
        and(
          gte(opsBoardOnlineSamples.bucketAt, start.getTime()),
          lt(opsBoardOnlineSamples.bucketAt, end.getTime())
        )
      )
      .orderBy(desc(opsBoardOnlineSamples.online), opsBoardOnlineSamples.bucketAt)
      .limit(1)
  ])

  const peakRow = peakRows[0]
  const submitted = posts + comments
  const approved = approvedPosts + approvedComments

  // 同比：上年无任何数据时整块隐藏
  const prevBounds = yearBounds(year - 1)
  const [prevSongRows, prevVotes, prevNewUsers] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        played: sql<number>`count(*) filter (where ${songs.played})::int`
      })
      .from(songs)
      .where(and(gte(songs.createdAt, prevBounds.start), lt(songs.createdAt, prevBounds.end))),
    countVotes(year - 1),
    countOf(
      users,
      and(
        gte(users.createdAt, prevBounds.start),
        lt(users.createdAt, prevBounds.end),
        notInArray(users.status, USER_STATUS_EXCLUDED)
      )
    )
  ])
  const prevTotal = Number(prevSongRows[0]?.total ?? 0)
  const prev =
    prevTotal > 0 || prevNewUsers > 0
      ? {
          requests: prevTotal,
          played: Number(prevSongRows[0]?.played ?? 0),
          newUsers: prevNewUsers,
          votes: prevVotes.total
        }
      : null

  const elapsedDays = Math.max(
    1,
    Math.round((Math.min(end.getTime(), getServerTimestamp()) - start.getTime()) / 86400000)
  )

  return {
    year,
    range,
    empty: false,
    siteTitle,
    asOf: asOfMonthDay(year, range.maxYear),
    songs: {
      total,
      played,
      pending: total - played,
      playedRate: percent(played, total),
      dailyAverage: Math.round((total / elapsedDays) * 10) / 10,
      peakDay: peakEntry
        ? {
            month: Number(peakEntry[0].slice(5, 7)),
            day: Number(peakEntry[0].slice(8, 10)),
            value: peakEntry[1]
          }
        : null
    },
    months: {
      requests: bucketByMonth(songRows.map((row) => row.createdAt)),
      played: bucketByMonth(playedRows.map((row) => row.createdAt))
    },
    users: {
      total: totalUsers,
      newUsers,
      activeUsers,
      byGrade: topNamed(new Map(gradeRows.map((row) => [String(row.grade), Number(row.count)])), 8)
    },
    votes: { total: voteStats.total, voters: voteStats.voters, topSongVotes: topSongs[0]?.votes ?? 0 },
    topArtists: topNamed(artistCounts, 5),
    topSongs,
    platforms: topNamed(platformCounts, 8),
    schedule: {
      count: scheduleRows.length,
      openDays: new Set(openDayRows.map((row) => String(row.playDate))).size,
      totalSeconds,
      slots: topNamed(slotCounts, 8)
    },
    semesters,
    replay: { total: replayTotal, approved: replayApproved, rate: percent(replayApproved, replayTotal) },
    collab: { total: collabTotal },
    cardCodes: {
      assigned: cardAssigned,
      redeemed: cardRedeemed,
      recycled: cardRecycled,
      failed: cardFailed
    },
    community: {
      posts,
      comments,
      likes: postLikes + commentLikes,
      approved,
      submitted,
      reports,
      appeals,
      violations,
      titles,
      resonance
    },
    ops: { announcements: announcementCount, nameChanges: nameChangeCount },
    source: {
      plugins: pluginRows.length,
      enabled: pluginRows.filter((row) => row.enabled).length,
      revisions: revisionCount
    },
    storage: { files: storageCount, sizeBytes: Number(storageRows[0]?.size ?? 0) },
    notifications: {
      sent: Number(notificationRows[0]?.sent ?? 0),
      read: Number(notificationRows[0]?.read ?? 0)
    },
    onlinePeak: peakRow
      ? { value: Number(peakRow.online), at: formatDateTime(new Date(Number(peakRow.bucketAt))) }
      : null,
    prev
  }
}

/** 系统年度报告；按 year 缓存 10 分钟 */
export const getSystemYearReview = async (
  year: number,
  range: { minYear: number; maxYear: number }
): Promise<SystemYearReview> =>
  reportCache.resolve(String(year), () => buildSystemReport(year, range))
