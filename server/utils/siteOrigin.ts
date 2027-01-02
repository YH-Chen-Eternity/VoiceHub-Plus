/**
 * VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
 * Copyright (C) 2026 YH-Chen-Eternity
 * SPDX-License-Identifier: GPL-3.0-only
 *
 * 本文件为社区版新增代码；完整许可证见仓库根目录 LICENSE。
 */

import { isIP } from 'node:net'
import type { H3Event } from 'h3'
import { getRequestHost, getRequestProtocol } from 'h3'
import { publicAddress } from '~~/server/utils/music-source-plugins/network'

const PLATFORM_ROUTED_ENV_KEYS = ['VERCEL', 'NETLIFY', 'CF_PAGES']

const isLocalOrPrivateHostname = (hostname: string) => {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!normalized) return false
  if (normalized === 'localhost') return true
  return isIP(normalized) !== 0 && !publicAddress(normalized)
}

/**
 * 邮件链接里的站点域名：显式配置 NUXT_PUBLIC_HOST 优先，未配置时自动识别请求 Host。
 * logTag 用于告警前缀，便于定位是哪个流程生成了链接。
 */
export function resolveSiteOrigin(event: H3Event, logTag = 'site-origin'): string {
  const config = useRuntimeConfig()
  if (config.public.host) {
    const protocol = config.public.host.startsWith('http')
      ? ''
      : process['env'].NODE_ENV === 'production'
        ? 'https://'
        : 'http://'
    return `${protocol}${config.public.host}`
  }

  const host = getRequestHost(event)
  const hostname = (() => {
    try {
      return new URL(`${getRequestProtocol(event)}://${host}`).hostname
    } catch {
      return ''
    }
  })()
  const platformRouted = PLATFORM_ROUTED_ENV_KEYS.some((key) => Boolean(process['env'][key]))
  if (!platformRouted && !isLocalOrPrivateHostname(hostname)) {
    console.warn(
      `[${logTag}] NUXT_PUBLIC_HOST 未配置，链接将使用请求 Host（${host}）；直连源站或反向代理透传客户端 Host 的部署下该值可被伪造，建议配置 NUXT_PUBLIC_HOST`
    )
  }
  return `${getRequestProtocol(event)}://${host}`
}
