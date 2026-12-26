import { getBeijingDateString, createBeijingTime } from '../../../app/utils/timeUtils.ts'
import { getServerDate } from '../serverTime.ts'

/**
 * 年度报告的纯计算工具：不依赖数据库与路径别名，供聚合层与单测共用。
 * 时间换算统一走 app/utils/timeUtils，本文件不做手工时区运算。
 */

export type YearReviewRange = { minYear: number; maxYear: number }

/** 校验并解析 year 查询参数；缺省取北京当前年 */
export const parseYearParam = (raw: unknown, range: YearReviewRange): number | null => {
  if (raw === undefined || raw === null || raw === '') return range.maxYear
  const text = String(raw).trim()
  if (!/^\d{4}$/.test(text)) return null
  const year = Number(text)
  if (year < range.minYear || year > range.maxYear) return null
  return year
}

/** 北京时间年初到年末对应的 UTC 边界 */
export const yearBounds = (year: number) => ({
  start: createBeijingTime(year, 0, 1),
  end: createBeijingTime(year + 1, 0, 1)
})

/** 统计截止的北京日期分量；当年取今天，历史年取 12 月 31 日 */
export const asOfMonthDay = (year: number, maxYear: number): { month: number; day: number } => {
  const date = year >= maxYear ? getBeijingDateString(getServerDate()) : `${year}-12-31`
  const [, month, day] = date.split('-')
  return { month: Number(month), day: Number(day) }
}

/** 中位数；空数组返回 null */
export const median = (values: readonly number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/** 百分数（0-100 整数）；分母为 0 时返回 0 */
export const percent = (part: number, total: number): number =>
  total > 0 ? Math.round((part / total) * 100) : 0

/** 百分位：value 在分布中超过的比例（0-100 整数）；样本不足时返回 null */
export const percentileOf = (value: number, distribution: readonly number[]): number | null => {
  if (distribution.length < 5) return null
  const below = distribution.filter((item) => item < value).length
  const equal = distribution.filter((item) => item === value).length
  return Math.round(((below + equal / 2) / distribution.length) * 100)
}

/** 分享 token 只接受 64 位十六进制 */
export const isValidShareToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export const sharePath = (token: string) => `/s/year-review/${token}`
export const shareCardPath = (token: string) => `/api/year-review/share/${token}/card.png`

/** 夜间时段：22:00 至次日 05:00 */
export const isLateNightHour = (hour: number) => hour >= 22 || hour < 5

/** 投稿时段划分 */
export const PERIOD_KEYS = ['lateNight', 'morning', 'noon', 'evening'] as const
export type PeriodKey = (typeof PERIOD_KEYS)[number]

export const periodOfHour = (hour: number): PeriodKey => {
  if (isLateNightHour(hour)) return 'lateNight'
  if (hour < 11) return 'morning'
  if (hour < 17) return 'noon'
  return 'evening'
}

export const SEASON_KEYS = ['spring', 'summer', 'autumn', 'winter'] as const
export type SeasonKey = (typeof SEASON_KEYS)[number]

/** 月份（0-11）→ 季节 */
export const seasonOfMonth = (month: number): SeasonKey => {
  if (month === 2 || month === 3 || month === 4) return 'spring'
  if (month === 5 || month === 6 || month === 7) return 'summer'
  if (month === 8 || month === 9 || month === 10) return 'autumn'
  return 'winter'
}

/** 北京日期串集合的最长连续天数 */
export const longestStreak = (dates: Iterable<string>): number => {
  const sorted = [...new Set(dates)].sort()
  if (!sorted.length) return 0
  let best = 1
  let run = 1
  for (let i = 1; i < sorted.length; i++) {
    const previous = Date.parse(`${sorted[i - 1]}T00:00:00Z`)
    const current = Date.parse(`${sorted[i]}T00:00:00Z`)
    run = Math.round((current - previous) / 86400000) === 1 ? run + 1 : 1
    if (run > best) best = run
  }
  return best
}

/** 投稿到播出的天数；playedAt 只在标记已播放时写入，未播放的投稿不可用 */
export const waitDays = (
  createdAt: Date,
  playedAt: Date | null,
  played: boolean
): number | null => {
  if (!played || !playedAt) return null
  return Math.max(0, Math.floor((playedAt.getTime() - createdAt.getTime()) / 86400000))
}
