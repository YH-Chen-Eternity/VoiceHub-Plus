import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ENTRY_MONTHS,
  ENTRY_SEEN_KEY_PREFIX,
  entrySeenKey,
  hasSeenEntry,
  markEntrySeen,
  pruneEntrySeen,
  resolveEntryYear
} from '../../app/utils/year-review-entry.ts'

const createStorage = () => {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
    size: () => map.size
  }
}

test('展示窗口只含 12 月与 1 月', () => {
  assert.deepEqual([...ENTRY_MONTHS], [12, 1])
})

test('12 月弹当年，1 月弹上一年，其余月份不弹', () => {
  assert.equal(resolveEntryYear(12, 2026), 2026)
  assert.equal(resolveEntryYear(1, 2026), 2025)
  for (const month of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    assert.equal(resolveEntryYear(month, 2026), null, `${month} 月不应弹窗`)
  }
})

test('非法月份与年份返回 null，不误弹', () => {
  assert.equal(resolveEntryYear(0, 2026), null)
  assert.equal(resolveEntryYear(13, 2026), null)
  assert.equal(resolveEntryYear(1.5, 2026), null)
  assert.equal(resolveEntryYear(NaN, 2026), null)
  assert.equal(resolveEntryYear(12, 1999), null)
  assert.equal(resolveEntryYear(12, NaN), null)
})

test('跨年边界：1 月不会弹到未来年份', () => {
  assert.equal(resolveEntryYear(1, 2027), 2026)
  assert.ok(resolveEntryYear(1, 2027)! < 2027)
})

test('按用户 + 年份记已读，不同用户互不影响', () => {
  const storage = createStorage()
  assert.equal(hasSeenEntry(storage, 1, 2026), false)
  markEntrySeen(storage, 1, 2026)
  assert.equal(hasSeenEntry(storage, 1, 2026), true)
  // 同用户下一年要能再弹
  assert.equal(hasSeenEntry(storage, 1, 2027), false)
  // 其他用户不受影响
  assert.equal(hasSeenEntry(storage, 2, 2026), false)
})

test('键名带用户与年份，避免不同账号串标记', () => {
  assert.equal(entrySeenKey(7, 2026), `${ENTRY_SEEN_KEY_PREFIX}7:2026`)
  assert.notEqual(entrySeenKey(7, 2026), entrySeenKey(8, 2026))
  assert.notEqual(entrySeenKey(7, 2026), entrySeenKey(7, 2025))
})

test('存储不可用时按已读处理，避免反复打扰', () => {
  assert.equal(hasSeenEntry(null, 1, 2026), true)
  assert.equal(hasSeenEntry(undefined, 1, 2026), true)
  const throwing = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('denied')
    },
    removeItem: () => {
      throw new Error('denied')
    }
  }
  assert.equal(hasSeenEntry(throwing, 1, 2026), true)
  // 写入与清理失败不抛错
  assert.doesNotThrow(() => markEntrySeen(throwing, 1, 2026))
  assert.doesNotThrow(() => pruneEntrySeen(throwing, 1, 2026))
  assert.doesNotThrow(() => markEntrySeen(null, 1, 2026))
})

test('清理旧标记后只保留当前年份', () => {
  const storage = createStorage()
  for (const year of [2021, 2022, 2023, 2024, 2025, 2026]) {
    markEntrySeen(storage, 1, year)
  }
  pruneEntrySeen(storage, 1, 2026)
  assert.equal(hasSeenEntry(storage, 1, 2026), true)
  for (const year of [2021, 2022, 2023, 2024, 2025]) {
    assert.equal(hasSeenEntry(storage, 1, year), false, `${year} 应被清理`)
  }
  assert.equal(storage.size(), 1)
})

test('关闭即视为已读，再次进入不弹', () => {
  const storage = createStorage()
  const userId = 3
  const year = resolveEntryYear(12, 2026)!
  markEntrySeen(storage, userId, year)
  assert.equal(hasSeenEntry(storage, userId, year), true)
  // 次年 1 月仍弹上一年（同一份报告），标记已在
  assert.equal(resolveEntryYear(1, 2027), 2026)
  assert.equal(hasSeenEntry(storage, userId, 2026), true)
})
