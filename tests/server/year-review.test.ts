import assert from 'node:assert/strict'
import test from 'node:test'
import { getBeijingDateString } from '../../app/utils/timeUtils.ts'
import {
  asOfMonthDay,
  isLateNightHour,
  isValidShareToken,
  longestStreak,
  median,
  parseYearParam,
  percent,
  percentileOf,
  periodOfHour,
  seasonOfMonth,
  shareCardPath,
  sharePath,
  waitDays,
  yearBounds
} from '../../server/utils/year-review/pure.ts'
import { isPublicApiPath } from '../../server/utils/auth-route-policy.ts'
import { resolveAdminRouteGuard } from '../../server/utils/admin-permission-routes.ts'
import {
  PRIV_YEAR_REVIEW,
  PRIVATE_PERMISSION_CODES,
  hasPermission
} from '../../app/utils/admin-permissions.ts'
import { SUPER_ADMIN_ONLY_PAGES } from '../../types/rolePages.ts'

const range = { minYear: 2024, maxYear: 2026 }

test('年份参数校验：缺省取当前年，越界与格式错误返回 null', () => {
  assert.equal(parseYearParam(undefined, range), 2026)
  assert.equal(parseYearParam('', range), 2026)
  assert.equal(parseYearParam(null, range), 2026)
  assert.equal(parseYearParam('2024', range), 2024)
  assert.equal(parseYearParam(2025, range), 2025)

  assert.equal(parseYearParam('2023', range), null)
  assert.equal(parseYearParam('2027', range), null)
  assert.equal(parseYearParam('abc', range), null)
  assert.equal(parseYearParam('26', range), null)
  assert.equal(parseYearParam('20260', range), null)
  assert.equal(parseYearParam('../2026', range), null)
})

test('年份边界按北京时间：跨年 UTC 时刻归入北京次年', () => {
  const { start, end } = yearBounds(2026)
  // 北京 2026-01-01 00:00 = UTC 2025-12-31 16:00
  assert.equal(start.toISOString(), '2025-12-31T16:00:00.000Z')
  assert.equal(end.toISOString(), '2026-12-31T16:00:00.000Z')

  assert.equal(getBeijingDateString(new Date('2025-12-31T16:30:00Z')).slice(0, 4), '2026')
  assert.equal(getBeijingDateString(new Date('2025-12-31T15:30:00Z')).slice(0, 4), '2025')
  // 边界上恰好等于年初
  assert.equal(getBeijingDateString(start), '2026-01-01')
})

test('统计截止日期：当年取今天，历史年取 12 月 31 日', () => {
  assert.deepEqual(asOfMonthDay(2025, 2026), { month: 12, day: 31 })
  assert.deepEqual(asOfMonthDay(2024, 2026), { month: 12, day: 31 })
  const current = asOfMonthDay(2026, 2026)
  assert.ok(current.month >= 1 && current.month <= 12)
  assert.ok(current.day >= 1 && current.day <= 31)
})

test('中位数与百分比', () => {
  assert.equal(median([]), null)
  assert.equal(median([3]), 3)
  assert.equal(median([1, 3, 5]), 3)
  assert.equal(median([1, 2, 3, 4]), 2.5)
  assert.equal(median([5, 1, 3]), 3)

  assert.equal(percent(0, 0), 0)
  assert.equal(percent(1, 4), 25)
  assert.equal(percent(3, 4), 75)
  assert.equal(percent(4, 4), 100)
})

test('百分位：样本不足时不给结论', () => {
  assert.equal(percentileOf(5, []), null)
  assert.equal(percentileOf(5, [1, 2, 3, 4]), null)
  // 中位秩口径：与最大值相等也只算超过 90%，不会给出虚高的 100%
  assert.equal(percentileOf(5, [1, 2, 3, 4, 5]), 90)
  assert.equal(percentileOf(1, [1, 2, 3, 4, 5]), 10)
  assert.equal(percentileOf(3, [1, 2, 3, 4, 5]), 50)
})

test('时段与季节划分', () => {
  assert.equal(isLateNightHour(22), true)
  assert.equal(isLateNightHour(0), true)
  assert.equal(isLateNightHour(4), true)
  assert.equal(isLateNightHour(5), false)
  assert.equal(isLateNightHour(21), false)

  assert.equal(periodOfHour(23), 'lateNight')
  assert.equal(periodOfHour(3), 'lateNight')
  assert.equal(periodOfHour(6), 'morning')
  assert.equal(periodOfHour(12), 'noon')
  assert.equal(periodOfHour(18), 'evening')

  assert.equal(seasonOfMonth(0), 'winter')
  assert.equal(seasonOfMonth(2), 'spring')
  assert.equal(seasonOfMonth(5), 'summer')
  assert.equal(seasonOfMonth(8), 'autumn')
  assert.equal(seasonOfMonth(11), 'winter')
})

test('最长连续点歌天数按北京日期串去重计算', () => {
  assert.equal(longestStreak([]), 0)
  assert.equal(longestStreak(['2026-01-01']), 1)
  assert.equal(longestStreak(['2026-01-01', '2026-01-01']), 1)
  assert.equal(longestStreak(['2026-01-01', '2026-01-02', '2026-01-04']), 2)
  assert.equal(longestStreak(['2026-01-03', '2026-01-01', '2026-01-02']), 3)
  // 跨月与跨年
  assert.equal(longestStreak(['2026-01-31', '2026-02-01']), 2)
  assert.equal(longestStreak(['2025-12-31', '2026-01-01']), 2)
})

test('等待天数：未播出的投稿没有播出时刻，不参与统计', () => {
  const created = new Date('2026-01-01T00:00:00Z')
  assert.equal(waitDays(created, new Date('2026-01-11T00:00:00Z'), true), 10)
  assert.equal(waitDays(created, null, false), null)
  assert.equal(waitDays(created, created, true), 0)
  // 播出时刻早于投稿时不下取负数
  assert.equal(waitDays(created, new Date('2025-12-30T00:00:00Z'), true), 0)
  // 未播出但有 playedAt（插入时刻）时不采用
  assert.equal(waitDays(created, new Date('2026-01-11T00:00:00Z'), false), null)
})

test('分享 token 只接受 64 位小写十六进制', () => {
  assert.equal(isValidShareToken('a'.repeat(64)), true)
  assert.equal(isValidShareToken('0'.repeat(64)), true)
  assert.equal(isValidShareToken('A'.repeat(64)), false)
  assert.equal(isValidShareToken('a'.repeat(63)), false)
  assert.equal(isValidShareToken('a'.repeat(65)), false)
  assert.equal(isValidShareToken('g'.repeat(64)), false)
  assert.equal(isValidShareToken(''), false)
  assert.equal(isValidShareToken(undefined), false)
  assert.equal(isValidShareToken(null), false)
  assert.equal(isValidShareToken('../../etc/passwd'), false)
  assert.equal(isValidShareToken('a'.repeat(64) + '/../x'), false)
})

test('分享路径与卡片路径', () => {
  const token = 'b'.repeat(64)
  assert.equal(sharePath(token), `/s/year-review/${token}`)
  assert.equal(shareCardPath(token), `/api/year-review/share/${token}/card.png`)
})

test('公开分享端点匿名放行只限 GET 与合法 token', () => {
  const token = 'c'.repeat(64)
  assert.equal(isPublicApiPath(`/api/year-review/share/${token}`, 'GET'), true)
  assert.equal(isPublicApiPath(`/api/year-review/share/${token}`, 'HEAD'), true)
  assert.equal(isPublicApiPath(`/api/year-review/share/${token}/card.png`, 'GET'), true)
  // 写操作不放行
  assert.equal(isPublicApiPath(`/api/year-review/share/${token}`, 'POST'), false)
  assert.equal(isPublicApiPath(`/api/year-review/share/${token}`, 'DELETE'), false)
  // 非法 token 不放行
  assert.equal(isPublicApiPath('/api/year-review/share/short', 'GET'), false)
  assert.equal(isPublicApiPath('/api/year-review/share', 'GET'), false)
  assert.equal(isPublicApiPath('/api/year-review/share/', 'GET'), false)
  // 生成与撤销必须登录
  assert.equal(isPublicApiPath('/api/year-review/share', 'POST'), false)
})

test('系统年度报告端点登记在守卫表且仅超管可访问', () => {
  const guard = resolveAdminRouteGuard('/api/admin/year-review', 'GET')
  assert.ok(guard)
  assert.equal(guard?.fallback, false)
  assert.deepEqual(guard?.any, [PRIV_YEAR_REVIEW])

  // 私有码只在持有全站通配时生效，priv:* 域通配覆盖不到
  assert.equal(PRIVATE_PERMISSION_CODES.includes(PRIV_YEAR_REVIEW), true)
  assert.equal(hasPermission(['*'], PRIV_YEAR_REVIEW), true)
  assert.equal(hasPermission(['priv:admin-console', 'priv:*'], PRIV_YEAR_REVIEW), false)
  assert.equal(hasPermission(['priv:admin-console'], PRIV_YEAR_REVIEW), false)

  // 页面为超管专属，不进可配置列表
  assert.equal(SUPER_ADMIN_ONLY_PAGES.includes('year-review'), true)
})

test('系统年度报告写操作未登记，默认拒绝', () => {
  const guard = resolveAdminRouteGuard('/api/admin/year-review', 'POST')
  assert.equal(guard?.deny, true)
})
