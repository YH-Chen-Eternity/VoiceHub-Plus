/**
 * 首页年度报告弹窗的触发判定（纯函数，无别名导入，供组件与单测共用）。
 *
 * 口径：只在北京时间 12 月与 1 月自动弹一次；12 月弹当年报告，1 月弹上一年度报告。
 * 是否已展示按「用户 + 报告年份」记在 localStorage，关闭即视为已读。
 */

/** 弹窗展示窗口的月份（北京时间） */
export const ENTRY_MONTHS = [12, 1] as const

/** localStorage 键前缀，完整键为 `${前缀}${userId}:${year}` */
export const ENTRY_SEEN_KEY_PREFIX = 'voicehub:year-review-entry:'

export interface EntryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * 该弹哪一年的报告；不在展示窗口内返回 null。
 * @param month 北京时间月份（1-12）
 * @param currentYear 北京时间当前年份
 */
export const resolveEntryYear = (month: number, currentYear: number): number | null => {
  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  if (!Number.isInteger(currentYear) || currentYear < 2000) return null
  if (month === 12) return currentYear
  if (month === 1) return currentYear - 1
  return null
}

export const entrySeenKey = (userId: number, year: number): string =>
  `${ENTRY_SEEN_KEY_PREFIX}${userId}:${year}`

/** 该用户该年份的弹窗是否已展示过；存储不可用时按已展示处理，避免反复打扰 */
export const hasSeenEntry = (
  storage: EntryStorage | null | undefined,
  userId: number,
  year: number
): boolean => {
  if (!storage) return true
  try {
    return storage.getItem(entrySeenKey(userId, year)) !== null
  } catch {
    return true
  }
}

/** 标记已展示；写入失败静默忽略，不阻塞页面 */
export const markEntrySeen = (
  storage: EntryStorage | null | undefined,
  userId: number,
  year: number
): void => {
  if (!storage) return
  try {
    storage.setItem(entrySeenKey(userId, year), String(Date.now()))
  } catch {
    // 隐私模式或配额满时写入失败，最坏结果是下次再弹一次
  }
}

/** 清理早于保留年份的标记，避免 localStorage 无限增长 */
export const pruneEntrySeen = (
  storage: EntryStorage | null | undefined,
  userId: number,
  keepYear: number
): void => {
  if (!storage) return
  try {
    for (let year = keepYear - 1; year >= keepYear - 5; year--) {
      storage.removeItem(entrySeenKey(userId, year))
    }
  } catch {
    // 同 markEntrySeen
  }
}
