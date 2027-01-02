/* Modified by YH-Chen-Eternity on 2026-10-23 */

// Modified by YH-Chen on 2026-10-17
type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

interface RoutePolicy {
  path: string
  methods: readonly HttpMethod[]
}

const GET_METHODS = ['GET', 'HEAD'] as const
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const

export const PASSWORD_CHANGE_ALLOWED_ROUTES: readonly RoutePolicy[] = [
  { path: '/api/auth/verify', methods: GET_METHODS },
  { path: '/api/auth/logout', methods: ['POST'] },
  { path: '/api/auth/change-password', methods: ['POST'] },
  { path: '/api/auth/set-initial-password', methods: ['POST'] },
  { path: '/api/auth/2fa/verify', methods: ['POST'] },
  { path: '/api/auth/2fa/send-email', methods: ['POST'] },
  { path: '/api/site-config', methods: GET_METHODS }
]

export const PUBLIC_API_EXACT_ROUTES: readonly RoutePolicy[] = [
  // 存活探针：容器 healthcheck 与宿主机看门狗匿名访问，仅返回 { status: 'ok' }
  { path: '/api/health', methods: GET_METHODS },
  { path: '/api/legal-consent', methods: ['GET', 'POST'] },
  { path: '/api/legal-documents', methods: GET_METHODS },
  { path: '/api/music-source-plugins/media', methods: GET_METHODS },
  { path: '/api/auth/login', methods: ['POST'] },
  { path: '/api/auth/register', methods: ['POST'] },
  { path: '/api/auth/email-code', methods: ['POST'] },
  { path: '/api/auth/grade-class-options', methods: GET_METHODS },
  // 携带 binding-token（而非登录态 token）访问，必须放行给接口自身校验
  { path: '/api/auth/oauth-register-options', methods: GET_METHODS },
  { path: '/api/auth/bind', methods: ['POST'] },
  { path: '/api/auth/oauth-register', methods: ['POST'] },
  { path: '/api/auth/2fa/verify', methods: ['POST'] },
  { path: '/api/auth/2fa/send-email', methods: ['POST'] },
  { path: '/api/auth/forgot-password', methods: ['POST'] },
  // 注销宽限期邮件撤销链接：不需要登录态，凭邮件里的限时令牌由接口自身校验
  { path: '/api/auth/cancel-account-deletion', methods: ['POST'] },
  { path: '/api/auth/reset-password', methods: ['POST'] },
  { path: '/api/auth/captcha', methods: GET_METHODS },
  // ESA 人机验证公共验证接口（登录/注册前置流程匿名签发凭证）
  { path: '/api/captcha/verify', methods: ['POST'] },
  { path: '/api/semesters/current', methods: GET_METHODS },
  { path: '/api/play-times', methods: GET_METHODS },
  { path: '/api/schedules/public', methods: GET_METHODS },
  { path: '/api/songs/count', methods: GET_METHODS },
  { path: '/api/songs/public', methods: GET_METHODS },
  { path: '/api/site-config', methods: GET_METHODS },
  // 首页公告栏（公开读取）
  { path: '/api/announcements', methods: GET_METHODS },
  { path: '/api/system/location', methods: GET_METHODS },
  { path: '/api/auth/webauthn/login', methods: ['POST'] },
  { path: '/api/music/resolve-url', methods: ['POST'] },
  { path: '/api/music/resolve', methods: ['POST'] },
  { path: '/api/music/state', methods: ['POST'] },
  { path: '/api/music/websocket', methods: GET_METHODS },
  { path: '/api/sys/time', methods: GET_METHODS },
  // 社区浏览曝光计数：游客也要计入小眼睛，端点自身只统计可见的已通过帖子并做去重。
  // 仅放行 POST；该路径的 GET 会落到 /api/community/ 前缀的游客只读规则上，无处理器即 404。
  { path: '/api/community/posts/views', methods: ['POST'] },
  // 边缘 rewriter 写攻击日志：用共享令牌鉴权，不走用户登录态
  { path: '/api/internal/attack-log', methods: ['POST'] }
]

// /api/music-source-plugins/* 不在公开 API 白名单中，要求登录态。
// 与 /api/native-api/ 的区别：native-api 是标准内置音源功能，面向匿名用户；
// 插件音源是管理员录入的第三方脚本，虽在 QuickJS/WASM 沙箱内执行（无宿主模块与文件、进程能力），
// 但沙箱仍按协议开放出站 http 能力，存在 SSRF 与出站请求放大风险，故要求登录。
// 例外：/api/music-source-plugins/media 由密封 ticket 授权，需作为 <audio> 直接请求的媒体代理匿名放行。
export const PUBLIC_API_PREFIX_ROUTES: readonly RoutePolicy[] = [
  { path: '/api/proxy/', methods: GET_METHODS },
  { path: '/api/bilibili/', methods: GET_METHODS },
  { path: '/api/api-enhanced/', methods: [...GET_METHODS, ...WRITE_METHODS] },
  { path: '/api/native-api/', methods: [...GET_METHODS, 'POST'] },
  { path: '/api/open/', methods: [...GET_METHODS, ...WRITE_METHODS] },
  { path: '/api/auth/webauthn/login/', methods: ['POST'] },
  // 上传的图片（公告栏图片走这里；运行时新增静态文件会被 Nitro 清单 404 掉）
  { path: '/api/media/', methods: GET_METHODS },
  // 公开图片 CDN 端点：仅公共可见资源（已启用公告 / 已通过帖子配图），端点自身校验可见性，
  // 未审核 / 已删除 / 影子封禁帖的图片一律 404
  { path: '/api/public/', methods: GET_METHODS },
  // 回声社区游客只读：仅放行 GET，游客到达端点后由各接口自行限定只读范围；
  // 需要登录的端点（me/blocks/review 等）自带 requireCommunityUser 校验，游客访问仍 401。
  { path: '/api/community/', methods: GET_METHODS }
]

function matchesMethod(policy: RoutePolicy, method: string): boolean {
  return policy.methods.includes(method.toUpperCase() as HttpMethod)
}

export function isPublicApiPath(pathname: string, method: string): boolean {
  if (/^\/api\/songs\/[1-9]\d*\/play-url$/.test(pathname) && ['GET', 'HEAD'].includes(method.toUpperCase())) return true
  // 封面图由站内固定地址读取，页面与外部客户端都要能直接加载
  if (/^\/api\/storage\/files\/[0-9a-f-]{36}\/content$/i.test(pathname) && ['GET', 'HEAD'].includes(method.toUpperCase())) return true
  // 年度报告公开分享：只放行 64 位十六进制 token 的读取与卡片图，其余方法与路径一律要求登录态
  if (/^\/api\/year-review\/share\/[0-9a-f]{64}(?:\/card\.png)?$/.test(pathname) && ['GET', 'HEAD'].includes(method.toUpperCase())) return true
  return (
    PUBLIC_API_EXACT_ROUTES.some(
      (policy) => pathname === policy.path && matchesMethod(policy, method)
    ) ||
    PUBLIC_API_PREFIX_ROUTES.some(
      (policy) => pathname.startsWith(policy.path) && matchesMethod(policy, method)
    )
  )
}

export function isAllowedDuringPasswordChange(pathname: string, method: string): boolean {
  return PASSWORD_CHANGE_ALLOWED_ROUTES.some(
    (policy) => pathname === policy.path && matchesMethod(policy, method)
  )
}

export function shouldBlockDuringPasswordChange(
  pathname: string,
  method: string,
  requirePasswordChange: boolean
): boolean {
  return (
    requirePasswordChange &&
    !isPublicApiPath(pathname, method) &&
    !isAllowedDuringPasswordChange(pathname, method)
  )
}

export function shouldBypassPublicApiAuthentication(
  pathname: string,
  method: string,
  hasToken: boolean
): boolean {
  return isPublicApiPath(pathname, method) && !hasToken
}

export function canBindOAuthIdentity(requirePasswordChange: boolean): boolean {
  return !requirePasswordChange
}
