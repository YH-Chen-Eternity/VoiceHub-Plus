import { defineEventHandler } from 'h3'
import { getServerDate } from '~~/server/utils/serverTime'
import { databaseManager } from '~~/server/utils/database-manager'
import { getInstanceId } from '~~/server/utils/instance-id'
import { isTelemetryEnabled } from '~~/server/utils/telemetry'
import { hasAdminPermission } from '~~/app/utils/admin-permissions'

// 系统状态分级：完整载荷（实例 ID、连接池与进程内存）仅 system-settings:read 持有者可见；
// 其余账号只需要数据库连通性用于概览页状态提示。
// 访问控制由 server/utils/admin-permission-routes.ts 的遗留接口守卫（system:read）统一负责。
export default defineEventHandler(async (event) => {
  const user = event.context.user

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

  // 受限载荷：只返回连通性，不暴露实例 ID、连接池与进程内存
  if (!hasAdminPermission(user, 'system-settings:read')) {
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
