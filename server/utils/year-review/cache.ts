import { getServerTimestamp } from '~~/server/utils/serverTime'

interface Entry<T> {
  value: T
  expiresAt: number
}

/**
 * 按 key 的模块级 TTL 缓存，带 in-flight 去重与容量上限。
 * 报告聚合是多表扫描，生产内存余量薄（MemAvailable 约 970 MB），因此限制条目数并在超限时淘汰最早写入的键。
 */
export function createKeyedTtlCache<T>(ttlMs: number, maxEntries: number) {
  const store = new Map<string, Entry<T>>()
  const pending = new Map<string, Promise<T>>()

  const evict = () => {
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value
      if (oldest === undefined) break
      store.delete(oldest)
    }
  }

  return {
    get(key: string): T | null {
      const entry = store.get(key)
      if (!entry) return null
      if (getServerTimestamp() >= entry.expiresAt) {
        store.delete(key)
        return null
      }
      return entry.value
    },
    set(key: string, value: T) {
      store.delete(key)
      store.set(key, { value, expiresAt: getServerTimestamp() + ttlMs })
      evict()
    },
    /** 命中直接返回；未命中时并发请求共用同一次加载 */
    async resolve(key: string, load: () => Promise<T>): Promise<T> {
      const hit = this.get(key)
      if (hit !== null) return hit
      const inflight = pending.get(key)
      if (inflight) return inflight
      const task = load()
        .then((value) => {
          this.set(key, value)
          return value
        })
        .finally(() => {
          pending.delete(key)
        })
      pending.set(key, task)
      return task
    },
    invalidate(key?: string) {
      if (key === undefined) {
        store.clear()
        return
      }
      store.delete(key)
    },
    get size() {
      return store.size
    }
  }
}
