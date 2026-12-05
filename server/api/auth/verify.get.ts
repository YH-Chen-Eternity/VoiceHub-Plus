import { db } from '~/drizzle/db'
import { users } from '~/drizzle/schema'
import { eq } from 'drizzle-orm'
import { createApiError } from '~~/server/utils/apiError'
import { getRolePermissionTemplatesCached, resolveRequirePasswordChange } from '~~/server/utils/system-settings-helper'
import { getPasswordSetupState } from '~~/server/utils/initial-password-policy'
import { resolveAvatarSource } from '~~/server/utils/user-avatar'
import { resolveEffectivePermissions } from '~~/app/utils/admin-permissions'
import { resolveEffectivePages } from '~~/types/rolePages'
import { getRolePagesCached } from '~~/server/utils/rolePagesSettings'

export default defineEventHandler(async (event) => {
  const authUser = event.context.user
  if (!authUser) {
    throw createApiError(401, 'AUTH_TOKEN_MISSING', '未提供认证令牌')
  }

  const userId = authUser.id

  // 用户资料始终从数据库获取，避免权限和绑定状态缓存过期。
  const userResult = await db.query.users.findFirst({
    where: eq(users.id, userId),
    columns: {
      id: true,
      username: true,
      name: true,
      grade: true,
      class: true,
      role: true,
      password: true,
      forcePasswordChange: true,
      forceUsernameChange: true,
      passwordChangedAt: true,
      avatarProvider: true,
      avatarProviderUserId: true,
      permissions: true
    },
    with: {
      identities: {
        columns: {
          provider: true,
          providerUsername: true,
          providerUserId: true,
          avatar: true,
          createdAt: true
        }
      }
    }
  })

  const dbUser = userResult || null

  if (!dbUser) {
    throw createApiError(401, 'USER_NOT_FOUND', '用户不存在')
  }

  // 与登录接口保持一致：按系统开关与用户状态计算强制改密及首次设置密码状态
  const requirePasswordChange = await resolveRequirePasswordChange(dbUser)
  const passwordSetupState = getPasswordSetupState(dbUser, requirePasswordChange)
  const perms = resolveEffectivePermissions(dbUser, await getRolePermissionTemplatesCached())

  // 角色后台页面权限：与登录接口一致下发生效页面（超管恒为全部页面）。
  // rolePages 读取失败不影响 verify 主流程，前端回退到内置默认页面。
  let effectivePages: string[] | undefined
  try {
    if (['ADMIN', 'SONG_ADMIN', 'BROADCASTER', 'REVIEWER'].includes(dbUser.role)) {
      effectivePages = resolveEffectivePages(dbUser.role, await getRolePagesCached()) ?? undefined
    }
  } catch (error) {
    console.warn('[Auth Verify] 解析角色页面权限失败:', error)
  }

  // 构建返回的用户对象，只包含需要的字段
  const avatarSource = resolveAvatarSource(dbUser, dbUser.identities || [])
  const user = {
    id: dbUser.id,
    username: dbUser.username,
    name: dbUser.name,
    grade: dbUser.grade,
    class: dbUser.class,
    role: dbUser.role,
    perms,
    effectivePages,
    forcePasswordChange: dbUser.forcePasswordChange,
    forceUsernameChange: dbUser.forceUsernameChange,
    passwordChangedAt: dbUser.passwordChangedAt,
    requirePasswordChange,
    ...passwordSetupState,
    has2FA: dbUser.identities?.some((id: any) => id.provider === 'totp') || false,
    avatar: avatarSource?.url ?? null
  }

  return {
    user,
    valid: true
  }
})
