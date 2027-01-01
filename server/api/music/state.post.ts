import { createError, defineEventHandler, readBody } from 'h3'
import { eq } from 'drizzle-orm'
import { db } from '~/drizzle/db'
import { songs } from '~/drizzle/schema'
import { broadcastMusicState, broadcastSongChange } from './websocket'
import { recordMusicSongChange, recordMusicStateUpdate } from '~~/server/utils/nowPlayingLive'
import { isServerlessRuntime } from '~~/server/utils/serverless-runtime'
import { getServerTimestamp } from '~~/server/utils/serverTime'
import { checkDistributedRateLimit } from '~~/server/utils/rateLimiter'
import { getClientIP } from '~~/server/utils/ip-utils'
import { isSameOriginCookieWriteRequest } from '~~/server/utils/request-utils'

const sanitizeText = (value: unknown, maxLength: number): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : ''

const sanitizeCoverUrl = (value: unknown): string => {
  const raw = sanitizeText(value, 2048)
  if (!raw) return ''
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? raw : ''
  } catch {
    return ''
  }
}

const sanitizeOptionalInt = (value: unknown): number | undefined => {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

export default defineEventHandler(async (event) => {
  // serverless 下客户端不会建立 SSE 连接（服务端已 410 拦截），广播只在内存内、必然无接收方，直接空操作
  if (isServerlessRuntime()) {
    return { success: true, noop: true }
  }

  const config = useRuntimeConfig(event)
  const configuredHost = typeof config.public?.host === 'string' ? config.public.host : ''
  if (!isSameOriginCookieWriteRequest(event, configuredHost)) {
    throw createError({
      statusCode: 403,
      message: '跨站请求被拒绝'
    })
  }

  const rate = await checkDistributedRateLimit(`music:state:${getClientIP(event)}`, 60, 60000)
  if (!rate.isAllowed) {
    throw createError({
      statusCode: 429,
      message: '请求过于频繁，请稍后再试'
    })
  }

  try {
    const body = await readBody(event)

    // 验证请求数据
    if (!body || typeof body !== 'object') {
      throw createError({
        statusCode: 400,
        message: '无效的请求数据'
      })
    }

    const { type, data } = body

    // 上报者身份由认证中间件注入；公开路径上的匿名播控端没有登录态，
    // 内存态据此区分「放歌员上报」与「播控端兜底」（见 nowPlayingLive）
    const reporter = event.context.user as { id?: number; role?: string } | undefined
    const reporterInfo = {
      userId: reporter?.id ?? null,
      role: reporter?.role ?? null
    }

    switch (type) {
      case 'state_update':
        // 音乐状态更新
        if (data && typeof data === 'object') {
          const musicState = {
            songId: sanitizeOptionalInt(data.songId),
            isPlaying: Boolean(data.isPlaying),
            position: Math.max(0, Number(data.position) || 0),
            duration: Math.max(0, Number(data.duration) || 0),
            volume: Math.min(1, Math.max(0, Number(data.volume) || 1)),
            playlistIndex: sanitizeOptionalInt(data.playlistIndex),
            timestamp: getServerTimestamp()
          }

          // 记录最后一条播放状态，供社区「正在播放」卡片读取（内存态，见 nowPlayingLive）
          recordMusicStateUpdate({
            songId: musicState.songId,
            isPlaying: musicState.isPlaying,
            position: musicState.position,
            duration: musicState.duration,
            ...reporterInfo
          })

          // 广播状态更新
          broadcastMusicState(musicState)

          return {
            success: true,
            message: '音乐状态已更新'
          }
        }
        break

      case 'song_change': {
        // 歌曲切换
        if (!data || typeof data !== 'object') break

        const songId = Number(data.songId)
        if (!Number.isInteger(songId) || songId <= 0) {
          throw createError({ statusCode: 400, message: '无效的歌曲 ID' })
        }

        // 元数据以数据库为准，禁止客户端伪造标题、歌手与封面
        const [song] = await db
          .select({
            id: songs.id,
            title: songs.title,
            artist: songs.artist,
            cover: songs.cover,
            durationSeconds: songs.durationSeconds
          })
          .from(songs)
          .where(eq(songs.id, songId))
          .limit(1)

        if (!song) {
          throw createError({ statusCode: 404, message: '歌曲不存在' })
        }

        const reportedDuration = Number(data.duration)
        const duration =
          Number.isFinite(reportedDuration) && reportedDuration > 0
            ? Math.min(Math.max(reportedDuration, 1), 86400)
            : song.durationSeconds || 0
        recordMusicSongChange({ songId: song.id, duration, ...reporterInfo })
        broadcastSongChange({
          songId: song.id,
          title: song.title,
          artist: song.artist,
          cover: song.cover || '',
          duration,
          playlistIndex: sanitizeOptionalInt(data.playlistIndex),
          timestamp: getServerTimestamp()
        })

        return {
          success: true,
          message: '歌曲切换已广播'
        }
      }

      case 'position_update':
        // 播放位置更新
        if (data && typeof data === 'object') {
          const positionState = {
            songId: sanitizeOptionalInt(data.songId),
            isPlaying: Boolean(data.isPlaying),
            position: Math.max(0, Number(data.position) || 0),
            duration: Math.max(0, Number(data.duration) || 0),
            volume: Math.min(1, Math.max(0, Number(data.volume) || 1)),
            timestamp: getServerTimestamp()
          }

          // 位置更新同样刷新内存播放态
          recordMusicStateUpdate({
            songId: positionState.songId,
            isPlaying: positionState.isPlaying,
            position: positionState.position,
            duration: positionState.duration,
            ...reporterInfo
          })

          // 广播位置更新
          broadcastMusicState(positionState)

          return {
            success: true,
            message: '播放位置已更新'
          }
        }
        break

      default:
        throw createError({
          statusCode: 400,
          message: '不支持的操作类型'
        })
    }

    throw createError({
      statusCode: 400,
      message: '无效的请求数据'
    })
  } catch (error: any) {
    console.error('Music state update error:', error)

    if (error.statusCode) {
      throw error
    }

    throw createError({
      statusCode: 500,
      message: '服务器内部错误'
    })
  }
})
