import { db } from '~/drizzle/db'
import { songs, users, votes } from '~/drizzle/schema'
import { and, asc, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm'
import {
  formatDateTime,
  getBeijingDateString,
  getBeijingHour,
  getBeijingMinute,
  getBeijingStartOfDay
} from '~/utils/timeUtils'
import { getSiteTitle } from '~~/server/utils/siteUtils'
import { resolveAvatarSource } from '~~/server/utils/user-avatar'
import type {
  PersonalYearReview,
  YearReviewArtist,
  YearReviewArtistTag,
  YearReviewPeriodKey,
  YearReviewPlatform,
  YearReviewSeason,
  YearReviewSeasonKey,
  YearReviewSongRef,
  YearReviewTopSong
} from '~~/types/year-review'
import { loadActiveDaysDistribution, loadSongGenres } from './common'
import {
  asOfMonthDay,
  isLateNightHour,
  longestStreak,
  median,
  percent,
  percentileOf,
  periodOfHour,
  SEASON_KEYS,
  seasonOfMonth,
  waitDays,
  yearBounds
} from './pure'
import { createKeyedTtlCache } from './cache'

const REPORT_TTL_MS = 5 * 60 * 1000
const REPORT_CACHE_ENTRIES = 200
// 百分位分布是全站聚合，条目少、TTL 略长
const DISTRIBUTION_TTL_MS = 10 * 60 * 1000

const reportCache = createKeyedTtlCache<PersonalYearReview>(REPORT_TTL_MS, REPORT_CACHE_ENTRIES)
const distributionCache = createKeyedTtlCache<number[]>(DISTRIBUTION_TTL_MS, 8)

interface SongRow {
  id: number
  title: string
  artist: string
  cover: string | null
  createdAt: Date
  played: boolean
  playedAt: Date | null
  musicPlatform: string | null
  musicId: string | null
}

const toSongRef = (row: SongRow): YearReviewSongRef => ({
  title: row.title,
  artist: row.artist,
  cover: row.cover
})

const loadUserProfile = async (userId: number) => {
  const row = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: {
      username: true,
      name: true,
      avatarProvider: true,
      avatarProviderUserId: true
    },
    with: {
      identities: {
        columns: {
          id: true,
          provider: true,
          providerUserId: true,
          providerUsername: true,
          avatar: true,
          createdAt: true
        }
      }
    }
  })
  if (!row) return { name: '', avatar: null as string | null }
  const avatar = resolveAvatarSource(row, row.identities || [])
  return { name: row.name || row.username, avatar: avatar?.url ?? null }
}

const loadYearSongs = async (userId: number, year: number): Promise<SongRow[]> => {
  const { start, end } = yearBounds(year)
  return db
    .select({
      id: songs.id,
      title: songs.title,
      artist: songs.artist,
      cover: songs.cover,
      createdAt: songs.createdAt,
      played: songs.played,
      playedAt: songs.playedAt,
      musicPlatform: songs.musicPlatform,
      musicId: songs.musicId
    })
    .from(songs)
    .where(and(eq(songs.requesterId, userId), gte(songs.createdAt, start), lt(songs.createdAt, end)))
    .orderBy(asc(songs.createdAt))
}

/** 上年各歌手投稿数，用于判定 New 与有点失宠 */
const loadPreviousArtistCounts = async (userId: number, year: number): Promise<Map<string, number>> => {
  const { start, end } = yearBounds(year - 1)
  const rows = await db
    .select({ artist: songs.artist, count: sql<number>`count(*)::int` })
    .from(songs)
    .where(and(eq(songs.requesterId, userId), gte(songs.createdAt, start), lt(songs.createdAt, end)))
    .groupBy(songs.artist)
  return new Map(rows.map((row) => [row.artist, Number(row.count)]))
}

const emptyReport = (
  year: number,
  range: { minYear: number; maxYear: number },
  siteTitle: string,
  user: { name: string; avatar: string | null }
): PersonalYearReview => ({
  year,
  range,
  empty: true,
  siteTitle,
  user,
  asOf: asOfMonthDay(year, range.maxYear),
  totals: { requests: 0, played: 0, votes: 0, likesReceived: 0 },
  firstSong: null,
  topArtists: [],
  topSongs: [],
  months: new Array(12).fill(0),
  monthArtists: new Array(12).fill(''),
  seasons: [],
  platforms: [],
  weatherKey: 'other',
  wait: null,
  activity: { days: 0, streak: 0, percentile: null },
  lateNight: null,
  keyword: { periodKey: 'evening', count: 0 },
  soul: { genre: null, genreCount: 0, topArtist: null, genres: [], resolvedPercent: 0 }
})

const buildPersonalReport = async (
  userId: number,
  year: number,
  range: { minYear: number; maxYear: number }
): Promise<PersonalYearReview> => {
  const { start, end } = yearBounds(year)
  const [rows, profile, siteTitle, votesCastRows] = await Promise.all([
    loadYearSongs(userId, year),
    loadUserProfile(userId),
    getSiteTitle(),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(votes)
      .where(and(eq(votes.userId, userId), gte(votes.createdAt, start), lt(votes.createdAt, end)))
  ])

  const votesCast = Number(votesCastRows[0]?.count ?? 0)
  if (!rows.length && votesCast === 0) return emptyReport(year, range, siteTitle, profile)

  const songIds = rows.map((row) => row.id)
  // 投稿收到的赞按 songId 聚合并限定在统计年内，与系统报告口径一致；走 vote_created_at_idx 与 vote_song_user_unique
  const voteRows = songIds.length
    ? await db
        .select({ songId: votes.songId, count: sql<number>`count(*)::int` })
        .from(votes)
        .where(
          and(
            inArray(votes.songId, songIds),
            gte(votes.createdAt, start),
            lt(votes.createdAt, end)
          )
        )
        .groupBy(votes.songId)
    : []
  const votesBySong = new Map(voteRows.map((row) => [row.songId, Number(row.count)]))
  const likesReceived = [...votesBySong.values()].reduce((sum, count) => sum + count, 0)

  const months = new Array(12).fill(0) as number[]
  const monthArtists = new Array(12).fill('') as string[]
  const monthArtistCounts = new Array(12).fill(null) as Array<Map<string, number> | null>
  const seasonCounts = new Map<YearReviewSeasonKey, number>()
  const platformCounts = new Map<string, number>()
  const periodCounts = new Map<YearReviewPeriodKey, number>()
  const allDates: string[] = []
  const nightDates = new Set<string>()
  let latestNight: SongRow | null = null

  for (const row of rows) {
    const dateString = getBeijingDateString(row.createdAt)
    const month = Number(dateString.slice(5, 7)) - 1
    const hour = getBeijingHour(row.createdAt)
    allDates.push(dateString)
    months[month]++

    const artistMap = monthArtistCounts[month] ?? new Map<string, number>()
    artistMap.set(row.artist, (artistMap.get(row.artist) ?? 0) + 1)
    monthArtistCounts[month] = artistMap

    const season = seasonOfMonth(month)
    seasonCounts.set(season, (seasonCounts.get(season) ?? 0) + 1)

    const platform = String(row.musicPlatform || '').trim() || 'other'
    platformCounts.set(platform, (platformCounts.get(platform) ?? 0) + 1)

    const period = periodOfHour(hour)
    periodCounts.set(period, (periodCounts.get(period) ?? 0) + 1)

    if (isLateNightHour(hour)) {
      nightDates.add(dateString)
      if (!latestNight || row.createdAt.getTime() > latestNight.createdAt.getTime()) latestNight = row
    }
  }

  monthArtistCounts.forEach((map, index) => {
    const top = map ? [...map.entries()].sort((a, b) => b[1] - a[1])[0] : null
    if (top) monthArtists[index] = top[0]
  })

  // 年度歌手：投稿数降序，并列按最早投稿；封面取该歌手得票最高的一首
  const artistBuckets = new Map<
    string,
    { count: number; firstAt: number; cover: string | null; bestVotes: number }
  >()
  for (const row of rows) {
    const songVotes = votesBySong.get(row.id) ?? 0
    const bucket = artistBuckets.get(row.artist)
    if (!bucket) {
      artistBuckets.set(row.artist, {
        count: 1,
        firstAt: row.createdAt.getTime(),
        cover: row.cover,
        bestVotes: songVotes
      })
      continue
    }
    bucket.count++
    bucket.firstAt = Math.min(bucket.firstAt, row.createdAt.getTime())
    if (songVotes > bucket.bestVotes || (songVotes === bucket.bestVotes && !bucket.cover && row.cover)) {
      bucket.bestVotes = songVotes
      if (row.cover) bucket.cover = row.cover
    }
  }
  const previousArtists = await loadPreviousArtistCounts(userId, year)
  const topArtists: YearReviewArtist[] = [...artistBuckets.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].firstAt - b[1].firstAt)
    .slice(0, 10)
    .map(([name, bucket], index) => {
      let tag: YearReviewArtistTag | null = null
      if (index === 0) tag = 'top'
      else if (!previousArtists.has(name)) tag = 'new'
      else if ((previousArtists.get(name) ?? 0) > bucket.count) tag = 'fading'
      return { name, count: bucket.count, tag, cover: bucket.cover }
    })

  // 年度歌曲：得票降序，同票按投稿时间
  const topSongs: YearReviewTopSong[] = [...rows]
    .sort((a, b) => {
      const diff = (votesBySong.get(b.id) ?? 0) - (votesBySong.get(a.id) ?? 0)
      return diff || a.createdAt.getTime() - b.createdAt.getTime()
    })
    .slice(0, 10)
    .map((row) => ({ ...toSongRef(row), votes: votesBySong.get(row.id) ?? 0, played: row.played }))

  const totalRequests = rows.length
  const playedRows = rows.filter((row) => row.played)
  const playedCount = playedRows.length
  const waitList = rows
    .map((row) => waitDays(row.createdAt, row.playedAt, row.played))
    .filter((days): days is number => days !== null)

  let wait: PersonalYearReview['wait'] = null
  if (waitList.length) {
    const longest = rows.reduce<{ row: SongRow; days: number } | null>((best, row) => {
      const days = waitDays(row.createdAt, row.playedAt, row.played)
      if (days === null) return best
      return !best || days > best.days ? { row, days } : best
    }, null)
    if (longest) {
      const companionRows = await db
        .select({ count: sql<number>`count(distinct ${songs.requesterId})::int` })
        .from(songs)
        .where(
          and(
            eq(songs.title, longest.row.title),
            eq(songs.artist, longest.row.artist),
            ne(songs.requesterId, userId),
            gte(songs.createdAt, start),
            lt(songs.createdAt, end)
          )
        )
      wait = {
        days: longest.days,
        song: toSongRef(longest.row),
        companions: Number(companionRows[0]?.count ?? 0),
        medianDays: median(waitList)
      }
    }
  }

  let lateNight: PersonalYearReview['lateNight'] = null
  if (latestNight) {
    const dayStart = getBeijingStartOfDay(latestNight.createdAt)
    const dayEnd = new Date(dayStart.getTime() + 86400000)
    const sameDayRows = await db
      .select({ requesterId: songs.requesterId, createdAt: songs.createdAt })
      .from(songs)
      .where(and(gte(songs.createdAt, dayStart), lt(songs.createdAt, dayEnd)))
    const companions = new Set<number>()
    for (const row of sameDayRows) {
      if (row.requesterId === userId) continue
      if (isLateNightHour(getBeijingHour(row.createdAt))) companions.add(row.requesterId)
    }
    const [, month, day] = getBeijingDateString(latestNight.createdAt).split('-')
    lateNight = {
      days: nightDates.size,
      month: Number(month),
      day: Number(day),
      hour: getBeijingHour(latestNight.createdAt),
      minute: getBeijingMinute(latestNight.createdAt),
      song: toSongRef(latestNight),
      companions: companions.size
    }
  }

  const activeDays = new Set(allDates).size
  const distribution = await distributionCache.resolve(String(year), () =>
    loadActiveDaysDistribution(year)
  )

  const platforms: YearReviewPlatform[] = [...platformCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, value]) => ({ key, value, percent: percent(value, totalRequests) }))

  const seasons: YearReviewSeason[] = SEASON_KEYS.map((key) => {
    const value = seasonCounts.get(key) ?? 0
    return { key, value, percent: percent(value, totalRequests), isTop: false }
  })
  const seasonTop = seasons.reduce((best, item) => (item.value > best.value ? item : best))
  if (seasonTop.value > 0) seasonTop.isTop = true

  const keywordEntry = [...periodCounts.entries()].sort((a, b) => b[1] - a[1])[0]

  // 灵魂底色素材：曲风一级分类占比 + 年度歌手
  const genreMap = await loadSongGenres(rows)
  const genreCounts = new Map<string, number>()
  let resolvedSongs = 0
  for (const row of rows) {
    const key = `${String(row.musicPlatform || '').trim()}:${String(row.musicId || '').trim()}`
    const genres = genreMap.get(key)
    if (!genres?.length) continue
    resolvedSongs++
    const primaries = new Set(
      genres.map((genre) => String(genre).split('-')[0].trim()).filter(Boolean)
    )
    for (const genre of primaries) genreCounts.set(genre, (genreCounts.get(genre) ?? 0) + 1)
  }
  const genreShares = [...genreCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, value]) => ({ name, percent: percent(value, resolvedSongs) }))
  const topGenre = genreShares[0]?.name ?? null

  const firstRow = rows[0]

  return {
    year,
    range,
    empty: false,
    siteTitle,
    user: profile,
    asOf: asOfMonthDay(year, range.maxYear),
    totals: { requests: totalRequests, played: playedCount, votes: votesCast, likesReceived },
    firstSong: firstRow
      ? { ...toSongRef(firstRow), requestedAt: formatDateTime(firstRow.createdAt) }
      : null,
    topArtists,
    topSongs,
    months,
    monthArtists,
    seasons,
    platforms,
    weatherKey: platforms[0]?.key ?? 'other',
    wait,
    activity: {
      days: activeDays,
      streak: longestStreak(allDates),
      percentile: percentileOf(activeDays, distribution)
    },
    lateNight,
    keyword: { periodKey: keywordEntry?.[0] ?? 'evening', count: keywordEntry?.[1] ?? 0 },
    soul: {
      genre: topGenre,
      genreCount: topGenre ? (genreCounts.get(topGenre) ?? 0) : 0,
      topArtist: topArtists[0]?.name ?? null,
      genres: genreShares,
      resolvedPercent: percent(resolvedSongs, totalRequests)
    }
  }
}

/** 个人年度报告；按 userId:year 缓存 5 分钟 */
export const getPersonalYearReview = async (
  userId: number,
  year: number,
  range: { minYear: number; maxYear: number }
): Promise<PersonalYearReview> =>
  reportCache.resolve(`${userId}:${year}`, () => buildPersonalReport(userId, year, range))
