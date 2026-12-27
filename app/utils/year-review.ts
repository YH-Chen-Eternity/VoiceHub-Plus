import { convertToHttps, getCoverLargeUrl, getCoverThumbUrl } from '~/utils/url'
import { getPlatformDisplayName } from '~/utils/platforms'

/**
 * 年度报告前端共享工具：封面地址、时间拼装、曲风文案映射。
 * 组件只做展示，取值一律走本模块与 useLocale 词典。
 */

/**
 * 封面地址：复用全站统一的尺寸收敛实现（网易云 / QQ 音乐 CDN 按参数缩放）。
 * @param {string|null|undefined} cover songs.cover 原值
 * @param {'thumb'|'large'} size 渲染尺寸档位
 * @returns {string} 可直接用于 <img src>；无封面时返回空串
 */
export const coverSrc = (cover, size = 'thumb') => {
  const raw = String(cover || '').trim()
  if (!raw) return ''
  const https = convertToHttps(raw.startsWith('//') ? `https:${raw}` : raw)
  return size === 'large' ? getCoverLargeUrl(https) : getCoverThumbUrl(https)
}

/** 封面加载失败时改走站内图片代理（第三方 CDN 防盗链） */
export const coverProxySrc = (cover) => {
  const raw = String(cover || '').trim()
  if (!raw) return ''
  const https = convertToHttps(raw.startsWith('//') ? `https:${raw}` : raw)
  return `/api/proxy/image?url=${encodeURIComponent(https)}`
}

/** 补零到两位 */
export const pad2 = (value) => String(Math.max(0, Number(value) || 0)).padStart(2, '0')

/** 北京时刻文本，如 03:59 */
export const formatClock = (hour, minute) => `${pad2(hour)}:${pad2(minute)}`

/** 数值千分位 */
export const formatCount = (value) => Number(value || 0).toLocaleString('en-US')

/**
 * 曲风 → 性格底色文案键。
 * 后端返回曲风一级分类原名，词典 soulTraits 未收录的归 other。
 */
export const soulTraitKey = (genre, soulTraits) => {
  const name = String(genre || '').trim()
  if (!name || !soulTraits || !Object.prototype.hasOwnProperty.call(soulTraits, name)) {
    return 'other'
  }
  return name
}

/** 平台显示名：走前端平台元数据共享模块的权威实现 */
export const platformLabel = (key, siteConfig, locale) =>
  getPlatformDisplayName(key, siteConfig, locale)

/** 曲风占比文本，如「民谣 42% · 流行 31%」 */
export const genreShareText = (genres) =>
  (genres || []).map((item) => `${item.name} ${item.percent}%`).join(' · ')
