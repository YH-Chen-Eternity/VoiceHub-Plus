import { defineEventHandler } from 'h3'
import { getServerDate } from '~~/server/utils/serverTime'
import { databaseManager } from '~~/server/utils/database-manager'
import { getInstanceId } from '~~/server/utils/instance-id'
import { isTelemetryEnabled } from '~~/server/utils/telemetry'
import { createApiError } from '~~/server/utils/apiError'

// 系统状态分级：仅管理员可见实例 ID、连接池与进程内存等内部细节；
// 歌曲管理员/放歌员只需要数据库连通性用于概览页状态提示。
const FULL_ADMIN_ROLES = ['ADMIN', 'SUPER_ADMIN']
const OVERVIEW_ROLES = ['SONG_ADMIN', 'BROADCASTER']

// 访问控制由 server/utils/admin-permission-routes.ts 的遗留接口守卫（system:read）统一负责；
// 这里再做一层显式角色白名单，避免持码的非常规角色读到完整运维细节。
export default defineEventHandler(async (event) => {
  const role = event.context.user?.role || ''
  // 放歌员概览页回归：BROADCASTER / SONG_ADMIN 依赖该接口显示数据库状态，
  // 因此必须放行受限载荷；其余角色（含 REVIEWER/普通用户/未登录）一律 403。
  if (![...FULL_ADMIN_ROLES, ...OVERVIEW_ROLES].includes(role)) {
    throw createApiError(403, 'SYSTEM_STATUS_FORBIDDEN', '没有查看系统状态的权限')
  }

  // 获取数据库连接状态
  let dbStatus: Awaited<ReturnType<typeof databaseManager.getConnectionStatus>>
  try {
    dbStatus = await databaseManager.getConnectionStatus()
  } catch (error) {
    // 细节只进服务端日志，响应不暴露内部错误
    console.error('[System Status] 获取数据库状态失败:', error)
    return {
      status: 'error',
      error: '获取系统状态失败',
      database: {
        connected: false,
        poolStatus: null,
        error: '获取数据库状态失败'
      }
    }
  }

  // 受限角色：只返回连通性，不暴露实例 ID、连接池与进程内存
  if (!FULL_ADMIN_ROLES.includes(role)) {
    return {
      status: 'ok',
      database: {
        connected: dbStatus.connected
      }
    }
  }

  try {
    const instanceId = await getInstanceId()
    const telemetryEnabled = await isTelemetryEnabled()

    let poolStatus = null
    try {
      poolStatus = await databaseManager.getConnectionPoolStatus()
    } catch (poolError) {
      console.warn('[System Status] Failed to get database pool status:', poolError)
    }

    // 数据库连接测试结果
    const dbTestResult = dbStatus.connected
    const dbError = dbStatus.connected ? null : dbStatus.error

    // 获取系统信息
    const systemInfo = {
      timestamp: getServerDate().toISOString(),
      uptime: process.uptime(),
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      memory: {
        used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
        total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
        external: Math.round(process.memoryUsage().external / 1024 / 1024)
      }
    }

    // 返回完整的系统状态
    return {
      status: 'ok',
      instance: {
        instanceId,
        telemetryEnabled
      },
      database: {
        connected: dbTestResult,
        poolStatus: poolStatus,
        connectionInfo: dbStatus,
        error: dbError
      },
      system: systemInfo
    }
  } catch (error) {
    // 细节只进服务端日志，响应不暴露内部错误
    console.error('[System Status] 获取系统状态失败:', error)

    return {
      status: 'error',
      error: '获取系统状态失败',
      database: {
        connected: false,
        poolStatus: null,
        error: '获取数据库状态失败'
      }
    }
  }
})
