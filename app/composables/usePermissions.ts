/* Modified by YH-Chen-Eternity on 2026-10-23 */

// Modified by YH-Chen on 2026-10-17
import { computed } from 'vue'
import { useAuth } from './useAuth'
import {
  ADMIN_CONSOLE_ROLES,
  MANAGER_ROLES,
  PAGE_PERMISSIONS,
  PRIV_GRANT,
  PRIV_ROLE_TEMPLATE,
  canAccessAdminConsole,
  canAccessAdminPage,
  canAssignRole,
  canUseAdminPage,
  hasPermission,
} from '~/utils/admin-permissions'
import { DEFAULT_ROLE_PAGES } from '~~/types/rolePages'

export const usePermissions = () => {
  const auth = useAuth()

  // 权限码由认证接口下发；未取得权限时不展示管理能力。
  const perms = computed(() => {
    const current = auth.user.value as any
    if (!current) return []
    if (Array.isArray(current.perms)) return current.perms
    return []
  })

  // 检查用户是否可以访问后台
  const canAccessAdmin = computed(() => canAccessAdminConsole(perms.value))

  // 检查用户是否可以访问指定页面
  // Plus 页面级回退：优先按上游权限码判定；未命中时回落到 rolePages 生效页面，
  // 让 BROADCASTER / REVIEWER 等 Plus 角色的后台可见性仍由角色页面配置决定。
  const canAccessPage = (page: string): boolean => {
    const role = auth.user.value?.role || ''
    if (role === 'SUPER_ADMIN') return true
    if (canAccessAdminPage(perms.value, page)) return true
    const effectivePages = (auth.user.value as any)?.effectivePages
    const pages = Array.isArray(effectivePages)
      ? effectivePages
      : DEFAULT_ROLE_PAGES[role as keyof typeof DEFAULT_ROLE_PAGES] || []
    return pages.includes(page)
  }
  const canUsePage = (page: string): boolean => canUseAdminPage(perms.value, page)
  const can = (code: string): boolean => canAccessAdmin.value && hasPermission(perms.value, code)

  // 获取用户可访问的页面列表（修改密码不属于后台页面）
  // Plus：上游权限码可达页面 ∪ rolePages 生效页面，再按 PAGE_PERMISSIONS 顺序排序
  const getUserPages = computed(() => {
    const pages = new Set<string>(
      Object.keys(PAGE_PERMISSIONS).filter((page) => page !== 'password' && canAccessAdminPage(perms.value, page))
    )
    const role = auth.user.value?.role || ''
    const effectivePages = (auth.user.value as any)?.effectivePages
    const rolePages = Array.isArray(effectivePages)
      ? effectivePages
      : DEFAULT_ROLE_PAGES[role as keyof typeof DEFAULT_ROLE_PAGES] || []
    for (const page of rolePages) {
      if (page !== 'password') pages.add(page)
    }
    const order = Object.keys(PAGE_PERMISSIONS)
    return [...pages].sort((a, b) => {
      const ai = order.indexOf(a)
      const bi = order.indexOf(b)
      if (ai === -1 || bi === -1) return ai === -1 ? (bi === -1 ? 0 : 1) : -1
      return ai - bi
    })
  })

  // 角色检查：用于身份展示，能力判断一律走权限码
  const isUser = computed(() => auth.user.value?.role === 'USER')
  // 发稿员：普通用户层级，仅豁免社区发帖/评论/图片限流，不进入管理后台
  const isContributor = computed(() => auth.user.value?.role === 'CONTRIBUTOR')
  const isSongAdmin = computed(() => auth.user.value?.role === 'SONG_ADMIN')
  const isBroadcaster = computed(() => auth.user.value?.role === 'BROADCASTER')
  const isReviewer = computed(() => auth.user.value?.role === 'REVIEWER')
  const isAdmin = computed(() => auth.user.value?.role === 'ADMIN')
  const isSuperAdmin = computed(() => auth.user.value?.role === 'SUPER_ADMIN')

  const isAdminOrAbove = computed(() => MANAGER_ROLES.includes(auth.user.value?.role || ''))
  const isSongAdminOrAbove = computed(() => ADMIN_CONSOLE_ROLES.includes(auth.user.value?.role || ''))

  // 角色分配受独立权限码与受保护角色约束，判定口径与后端 canAssignRole 一致
  // availableRoles 传入含动态角色的完整名单时按其判定
  const canManageUserRole = (targetRole: string, availableRoles?: readonly string[]): boolean =>
    canAssignRole(auth.user.value, targetRole, availableRoles)

  // 社区权限
  const canReviewCommunity = computed(() => {
    const role = auth.user.value?.role
    return ['REVIEWER', 'ADMIN', 'SUPER_ADMIN'].includes(role || '')
  })

  const isCommunityAdmin = computed(() => ['ADMIN', 'SUPER_ADMIN'].includes(auth.user.value?.role || ''))

  // 检查是否可以打印排期
  const canPrintSchedule = computed(() => can('schedule:read'))

  // 授权能力：编辑角色模板（权限矩阵）/ 按用户显式授权
  const canManageRoleTemplates = computed(() => can(PRIV_ROLE_TEMPLATE))
  const canGrantPermissions = computed(() => can(PRIV_GRANT))

  return {
    // 权限码
    perms,
    can,

    // 页面访问权限
    canAccessAdmin,
    canAccessPage,
    canUsePage,
    getUserPages,

    // 角色检查
    isUser,
    isContributor,
    isSongAdmin,
    isBroadcaster,
    isReviewer,
    isAdmin,
    isSuperAdmin,
    isAdminOrAbove,
    isSongAdminOrAbove,

    // 功能权限
    canPrintSchedule,
    canManageRoleTemplates,
    canGrantPermissions,

    // 社区权限
    canReviewCommunity,
    isCommunityAdmin,

    // 用户管理权限
    canManageUserRole
  }
}
