/**
 * 系统年度报告的准入判定：与后台页面 SUPER_ADMIN_ONLY_PAGES 保持一致，
 * 私有码 priv:year-review 只在持有全站通配 `*` 时生效。
 */
import { hasAdminPermission, PRIV_YEAR_REVIEW } from '~~/app/utils/admin-permissions'

export const isSuperAdminUser = (user: { perms?: readonly string[] } | null | undefined): boolean =>
  hasAdminPermission(user, PRIV_YEAR_REVIEW)
