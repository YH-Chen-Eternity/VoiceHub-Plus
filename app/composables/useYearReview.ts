import { ref, computed } from 'vue'
import { useLocale } from '~/utils/locale'
import { useServerErrors } from '~/composables/useLocaleText'
import { useSiteConfig } from '~/composables/useSiteConfig'

/**
 * 年度报告数据加载与年份切换。
 * 个人报告与系统报告共用一套加载/错误/年份状态，页面只负责渲染。
 */
export const useYearReview = (endpoint) => {
  // 服务端渲染时 $fetch 不会带上当前请求的 Cookie，改用 useRequestFetch 透传登录态
  const requestFetch = useRequestFetch()
  const { yearReview } = useLocale()
  const { localize } = useServerErrors()
  const { siteConfig, initSiteConfig } = useSiteConfig()

  const year = ref(null)
  const data = ref(null)
  const pending = ref(true)
  const errorMessage = ref('')

  const range = computed(() => data.value?.range ?? { minYear: 0, maxYear: 0 })
  const years = computed(() => {
    const { minYear, maxYear } = range.value
    if (!minYear || !maxYear || minYear > maxYear) return []
    const list = []
    for (let item = maxYear; item >= minYear; item--) list.push(item)
    return list
  })
  const isEmpty = computed(() => Boolean(data.value?.empty))

  const fetchOnce = async (targetYear) => {
    const response = await requestFetch(endpoint, {
      query: targetYear ? { year: targetYear } : undefined,
      // 报告聚合可能触发曲风现查，放宽超时避免弱网下被判定失败
      timeout: 30000
    })
    const payload = response?.data ?? response
    data.value = payload
    year.value = payload?.year ?? targetYear
  }

  const load = async (targetYear) => {
    pending.value = true
    errorMessage.value = ''
    try {
      await fetchOnce(targetYear)
    } catch (error) {
      // 冷启动时前端资源与接口可能同时重建，连接被重置不代表数据不可用，重试一次
      try {
        await fetchOnce(targetYear)
      } catch (retryError) {
        data.value = null
        errorMessage.value = localize(retryError, yearReview.value?.errorDesc || '')
      }
    } finally {
      pending.value = false
    }
    // 平台显示名依赖站点词典；失败不影响报告主体，单独兜底
    if (import.meta.client) {
      try {
        await initSiteConfig()
      } catch {
        // 站点配置缺失时回落到内置平台名
      }
    }
  }

  const switchYear = async (targetYear) => {
    if (!targetYear || targetYear === year.value || pending.value) return
    await load(targetYear)
  }

  return {
    year,
    data,
    pending,
    errorMessage,
    range,
    years,
    isEmpty,
    siteConfig,
    load,
    switchYear
  }
}
