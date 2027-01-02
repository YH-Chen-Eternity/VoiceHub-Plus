# VoiceHub 定制源码修改说明

> 首次生成：2026-10-23（对应源码包 `voicehub-plus-final2-20261023.tar.gz`）
> 最后更新：2027-01-02
> 上游基线：`YH-Chen-Eternity/VoiceHub-Plus`（v1.6.0.8，2026-12-06 同步）

本文说明「相对上游基线到底改了哪些文件、每处改动的目的、改完后的行为」。
所有结论来自源码逐文件对比与运行验证，不是凭记忆整理。

第一至九章是 2026-10-23 首版的完整记录，第十章起按时间追加各轮改动，每轮单独成节。

---

## 一、改动规模（2026-10-23 首版）

| 项目 | 数量 | 说明 |
|---|---:|---|
| 新增文件 | 19 | 不含 `deploy/` 参考部署文件 |
| 修改文件 | 32 | 无删除文件 |
| 新增数据库迁移 | 4 | 迁移总数变为 67 |
| 新增参考部署文件 | 9 | `deploy/` 目录，独立于 Nuxt 构建 |
| 删除文件 | 0 | — |

对比方法（结果为 19 新增 / 32 修改 / 0 删除）：

```bash
diff -rq \
  --exclude=.git --exclude=node_modules --exclude=.output --exclude=.nuxt \
  --exclude=deploy --exclude=package-lock.json \
  /path/to/upstream /path/to/voicehub-plus-final2-20261023
```

> 注意：V1.6.0.5 上游（VoiceHub-Plus）本身已包含匿名投稿、公告栏、注册审核、
> 实名/用户名变更等功能，这些**不是本次新增**，升级上游时不要重复实现。
> 本次新增的是「安全会话、登录审计、攻击日志、管理员守卫、密码流程人机验证」等加固项。

---

## 二、如何使用这份源码

### 2.1 目录结构

```
voicehub-plus-final2-20261023/
├── app/                 Nuxt 前端 + Drizzle schema/migrations
├── server/              Nitro 服务端接口与工具
├── public/              静态资源
├── deploy/              线上参考配置（compose / nginx / rewriter / env 示例）
├── Dockerfile           多阶段构建：node:24-alpine 构建 → Nitro 运行
├── package.json         name=voicehub-plus, version=1.6.0.5
├── package-lock.json    锁定依赖
└── CUSTOM_CHANGES.md    本文件
```

### 2.2 重新构建镜像

```bash
cd <源码目录>
docker build -t voicehub-voicehub:rebuild-YYYYMMDD .
# 修改部署目录 .env 的 VOICEHUB_IMAGE 后：
cd <部署目录> && docker compose up -d voicehub
```

数据库迁移由应用启动流程执行；迁移文件在 `app/drizzle/migrations/`。
构建前不要删除 `package-lock.json`，否则依赖版本会漂移。

### 2.3 回滚

```bash
# 镜像回滚
sed -i 's/^VOICEHUB_IMAGE=.*/VOICEHUB_IMAGE=<上一版镜像标签>/' <部署目录>/.env
cd <部署目录> && docker compose up -d voicehub
```

数据库迁移是向前兼容的（只加表/加列），回滚旧镜像不需要删表；但旧镜像不会使用新增的审计/攻击日志表。

---

## 三、新增文件（19 个）

### 3.1 攻击日志与封禁管理

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `app/components/Admin/AttackLogs.vue` | 新增管理端页面：攻击事件表格、类型/时间筛选、刷新；永久封禁 / IP 临时锁定 / 指纹锁定三栏；超级管理员可点「解封」 | 让站长在后台直接看到边缘层拦截了谁、为什么拦，并能对误封自助解封，不必登服务器改文件 |
| `server/api/admin/attack-logs.get.ts` | 新增 `GET /api/admin/attack-logs`；仅 `ADMIN`/`SUPER_ADMIN`；支持 `limit`（1–500，默认 200）、`kind`、`hours`（0–720） | 为后台攻击日志页提供查询接口；限制返回条数和时间范围，避免大表拖垮数据库 |
| `server/api/admin/permanent-bans.get.ts` | 新增 `GET /api/admin/permanent-bans`；仅管理员 | 读取 rewriter 当前的三类封禁快照（永久 / IP 锁定 / 指纹锁定） |
| `server/api/admin/permanent-bans.post.ts` | 新增 `POST /api/admin/permanent-bans`；仅 `SUPER_ADMIN`；校验 IP 用 `net.isIP`、指纹用字符白名单；调用 rewriter 解封 | 把「解封」收敛为超级管理员操作，避免普通管理员误放攻击源；输入校验防注入/畸形值 |
| `server/api/internal/attack-log.post.ts` | 新增 `POST /api/internal/attack-log`；`x-attack-token` 与 `ATTACK_LOG_TOKEN` 做 `timingSafeEqual`；未配置令牌返回 503；类型白名单 `brute_force/enumeration/banned/region/script`；所有字段截断后入库 | 给 rewriter 一个受控的攻击事件写入口；避免日志接口被公网伪造写入、避免超长字段撑爆数据库 |
| `server/utils/rewriterBans.ts` | 新增 rewriter 内部调用封装：`GET /__internal/bans`、`POST /__internal/unban`，携带 `ATTACK_LOG_TOKEN`，5 秒超时 | 应用不直接读 rewriter 状态文件，统一走内部 HTTP；rewriter 不可用时返回 502 而不是 500 |
| `server/utils/requireAdmin.ts` | 新增 `requireAdmin(event, roles)` / `requireSuperAdmin(event)` | 统一管理接口的登录与角色校验，减少各接口各写一套导致漏判 |
| `server/middleware/zz-admin-guard.ts` | 新增全局兜底：所有 `/api/admin/**` 必须登录且角色为 `ADMIN`/`SUPER_ADMIN`/`SONG_ADMIN`；`SONG_ADMIN` 只允许 6 个白名单路径；写操作自动记审计 | 即使某个接口自己忘了鉴权，也会被全局中间件拦住；同时把歌曲管理员的权限压到最小 |
| `server/utils/adminAudit.ts` | 新增审计写入：操作者 id/用户名、action、target、IP、UA；写失败只记日志不阻断业务 | 管理端增删改可追溯；审计故障不影响正常运营 |

### 3.2 密码流程人机验证

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/utils/password-turnstile.ts` | 新增 `assertPasswordTurnstile(body, ip)`：仅在后台启用 Turnstile 时校验；无 token 返回 400，校验失败返回 400，Turnstile 服务异常返回 500 | 给「忘记密码 / 重置密码 / 修改密码」补上登录接口已有的人机验证，阻断脚本批量试邮箱、批量改密 |

### 3.3 备份触发保护

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/utils/backupTriggerToken.ts` | 新增 `assertBackupTriggerToken(event)`：`BACKUP_TRIGGER_TOKEN` 未配置时放行（兼容旧行为）；配置后从 `?token=` 或 `x-backup-token` 读取并 `timingSafeEqual` | 允许给外部定时器触发备份的 URL 加共享令牌，避免公开接口被随意调用 |

### 3.4 数据库迁移（4 个）

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `app/drizzle/migrations/20261018010000_add_admin_audit_log.sql` | 新建 `AdminAuditLog` 表 + `createdAt`、`action` 索引 | 管理端敏感操作审计 |
| `app/drizzle/migrations/20261018013000_add_login_attempt_log.sql` | 新建 `LoginAttempt` 表 + `createdAt`、`username` 索引 | 登录成功/失败/锁定追溯 |
| `app/drizzle/migrations/20261018030000_add_name_change_field.sql` | `NameChangeRequest` 增加 `field`（默认 `NAME`，非空） | 区分「改姓名」与「改用户名」两类申请 |
| `app/drizzle/migrations/20261018120000_add_attack_log.sql` | 新建 `AttackLog` 表 + 时间/IP/类型索引 | 存 rewriter 上报的攻击事件 |

### 3.5 品牌资源（4 个）

| 文件 | 作用 |
|---|---|
| `public/images/logo.png` | 站点 Logo 素材（后台站点配置/页面图片 URL 可引用） |
| `public/images/school-logo-light.png` | 浅色背景校徽素材 |
| `public/images/校徽.png` | 校徽原图 |
| `public/images/校徽.webp` | 校徽 WebP 压缩版 |

这些是静态素材，不参与业务逻辑；不引用也不会导致构建或运行失败。

### 3.6 参考部署文件（`deploy/`，9 个，不进入镜像）

| 文件 | 作用 |
|---|---|
| `deploy/docker-compose.yml` | 生产编排参考：rewriter → voicehub → postgres/redis，端口只绑 `127.0.0.1`，TZ=UTC |
| `deploy/.env.example` | 环境变量模板（不含真实密钥） |
| `deploy/nginx/voicehub.conf` | 站点主配置：443、mTLS `ssl_verify_client on`、回源 3001、限流、安全头 |
| `deploy/nginx/voicehub-proxy.conf` | 统一回源 proxy 头，放大 header 缓冲避免 Nuxt SSR 502 |
| `deploy/nginx/cloudflare-real-ip.conf` | Cloudflare 真实 IP 还原 |
| `deploy/nginx/99-performance.conf` | 连接数限制与静态缓存 |
| `deploy/rewriter/app-rewriter.js` | 边缘安全层源码副本（地域闸/封禁/脚本识别/攻击声明页/攻击上报/内部解封接口） |
| `deploy/rewriter/guangdong-cidrs.txt` | 广东放行网段 |
| `deploy/rewriter/geo-allow-cidrs.txt` | 地域闸其他放行网段 |

`deploy/` 只是「可重建的参考副本」，线上配置由部署方自行维护。
不要用 `deploy/docker-compose.yml` 直接覆盖生产文件（生产有真实密钥与卷路径）。

---

## 四、修改文件（32 个）

> 下面按功能分组，便于理解「为什么改」。同一个文件涉及多项改动时会在多节重复出现
> （如 `login.post.ts` 同时改会话和登录日志、`schema.ts` 同时加三张表）；
> **按文件去重后共 32 个修改文件**。§4.5 列出的两个是新增工具文件，放在这里是为了说明
> 它们与管理员接口改动的关联，不重复计入 32。

### 4.1 登录态有效期：沿用上游 7 天

按用户 2027-01-02 要求，登录会话有效期恢复上游策略：JWT、Cookie、数据库会话均为 7 天，保留 24 小时自动续期；不再对特定账号状态做额外放行。

| 文件 | 改动 | 作用 |
|---|---|---|
| `server/utils/jwt-enhanced.ts` | `TOKEN_EXPIRES: '7d'`；`REFRESH_THRESHOLD: 24h` | 与上游一致，剩余 24 小时内自动续期 |
| `server/utils/auth-session.ts` | `AUTH_SESSION_MAX_AGE_SECONDS: 7d` | 数据库会话与 JWT 对齐 |
| `server/middleware/auth.ts` 与各登录入口 | Cookie `maxAge` 7 天 | 统一到上游口径 |

**说明**：社区版的恢复邮箱唯一/合并账号、自助注销宽限期等数据模型仍保留在库表与后台接口中，但登录与鉴权中间件只放行 `active` 状态（与上游一致）；处于 `pending_deletion`、`merged` 等状态的账号不能登录。自助注销改为「宽限期保留 + 不解锁登录 + 邮件撤销链接」：确认注销后撤销全部登录会话，撤销只能通过确认邮件中的限时链接（30 天，绑定申请时间，重新申请后旧链接失效），公开接口 `/api/auth/cancel-account-deletion` 与页面 `/cancel-account-deletion` 承接；后台审核页仍可撤销或立即清理。原文中「7 天 → 6 小时、关闭续期」的记录已随本次恢复失效。

### 4.2 密码流程接入 Turnstile

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/api/auth/forgot-password.post.ts` | 读取 body 后调用 `assertPasswordTurnstile` | 忘记密码第一步/第二步都要求人机验证（启用时） |
| `server/api/auth/reset-password.post.ts` | 校验 token/新密码前调用 `assertPasswordTurnstile` | 重置密码链接被脚本批量尝试时先过 Turnstile |
| `server/api/auth/change-password.post.ts` | 校验旧密码前调用 `assertPasswordTurnstile` | 已登录用户改密也要过人机验证，防会话被盗后脚本改密 |
| `app/pages/forgot-password.vue` | 引入 `TurnstileWidget`；两步都带 token；切换步骤/失败后重置 widget；返回上一步统一走 `goBack()` | 前端能完成验证并正确换新 token（Turnstile token 一次性） |
| `app/pages/reset-password.vue` | 引入 `TurnstileWidget`，提交带 `turnstileToken`，失败重置 | 重置页可视化验证 |
| `app/components/Auth/ChangePasswordForm.vue` | 非首次登录时显示 Turnstile；提交带 token；失败重置 | 改密表单可视化验证 |
| `app/composables/useAuth.ts` | `changePassword` 增加第三个参数 `turnstileToken` 并放入请求体 | 前端把 token 传到服务端 |

**行为**：后台未启用 Turnstile 时完全不拦截；启用后，上述三个流程缺 token 会返回
`AUTH_CAPTCHA_REQUIRED`，前端会显示人机验证组件。首次登录强制设密不要求 Turnstile
（此时用户刚通过登录验证，且必须设置初始密码）。

### 4.3 登录尝试日志

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/api/auth/login.post.ts` | 内联 `recordLoginAttempt()`；记录 `account_locked`、`no_user`、`wrong_password`、`status_rejected`、`success` 五类结果；写入用户名、IP、UA、详情，字段截断 | 登录失败/成功可追溯，便于判断撞库、枚举、锁定误伤；不记录密码 |
| `app/drizzle/schema.ts` | 新增 `LoginAttempt` 表定义与类型 | 与迁移文件对应，Drizzle 查询可用 |

**注意**：`no_user` 会记录「被尝试但不存在的用户名」，这是安全审计需要；
该表目前没有自动清理策略，长期运行应加保留期（见第九节）。

### 4.4 攻击日志与封禁

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `app/drizzle/schema.ts` | 新增 `AttackLog`、`AdminAuditLog`、`LoginAttempt` 三张表；`NameChangeRequest` 增加 `field` | 代码模型与 4 个迁移一致 |
| `app/drizzle/migrations/meta/_journal.json` | 注册 4 个新迁移（idx 63–66） | 保证启动时按顺序执行迁移 |
| `server/utils/auth-route-policy.ts` | 公开 API 白名单增加 `POST /api/internal/attack-log` | 让 rewriter 不带用户 Cookie 也能写日志；接口自身用共享令牌鉴权 |
| `app/composables/usePermissions.ts` | `ADMIN` / `SUPER_ADMIN` 增加 `attack-logs` 页面权限 | 只有管理员能在后台看到攻击日志菜单 |
| `app/components/Admin/Sidebar.vue` | 增加「攻击日志」菜单与 `ShieldAlert` 图标 | 后台入口 |
| `app/pages/dashboard.vue` | 增加 `attack-logs` Tab，懒加载 `AdminAttackLogs` | 页面挂载与权限判断 |
| `app/utils/locale/zh-CN.ts` | 增加攻击日志全部中文文案、菜单名 | 中文界面完整 |
| `app/utils/locale/en-US.ts` | 增加攻击日志全部英文文案、菜单名 | 英文界面完整 |

**数据流**：rewriter 检测到暴力破解/枚举/封禁命中/地域阻断/脚本行为
→ `POST /api/internal/attack-log`（`x-attack-token`）
→ `AttackLog` 表
→ 后台「攻击日志」页。
解封走反向链路：后台 → `/api/admin/permanent-bans` → rewriter `/__internal/unban`。

### 4.5 管理员权限与审计

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/middleware/zz-admin-guard.ts` | 见新增文件表；所有 `/api/admin/**` 兜底鉴权，`SONG_ADMIN` 仅 6 个路径，写操作审计 | 防止单个接口漏鉴权导致越权；把歌曲管理员限制在排期/歌曲/重播相关只读或必要操作 |
| `server/utils/adminAudit.ts` | 见新增文件表 | 管理端写操作留痕 |

`SONG_ADMIN` 白名单：

```
GET  /api/admin/schedule/full
GET  /api/admin/schedule/song-pool
POST /api/admin/songs/mark-played
GET  /api/admin/songs/duration
POST /api/admin/songs/duration
GET  /api/admin/replay-requests
```

白名单只是「允许进入接口」，接口内部若还有更严格角色判断，以接口为准
（例如 `schedule/full` 自身仍要求 `ADMIN`，因此歌曲管理员实测为 403）。

### 4.6 备份接口令牌

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/api/open/backup/auto.post.ts` | handler 改为接收 `event`，第一行调用 `assertBackupTriggerToken(event)` | 配置令牌后，外部必须带正确 token 才能触发备份；未配置时保持旧行为 |

### 4.7 公开留言审核通知

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/api/songs/replay.post.ts` | 当重播申请的公开留言状态为 `PENDING` 时，给所有 `ADMIN`/`SUPER_ADMIN` 插入站内通知；失败只记日志 | 以前公开留言待审没有提醒，容易长期积压；现在管理员在站内能收到 |
| `server/services/songRequestService.ts` | 投稿歌曲的公开留言为 `PENDING` 时同样通知管理员；同时给 `playUrl` 增加 `http(s)://` 校验 | 同上；并阻止 `javascript:`/`data:` 等非 HTTP 播放链接进入数据库/前端 |

### 4.8 通知收敛

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/utils/registration-notify.ts` | 移除 `enqueueAstrbotGroupEvent` 群推送；改为直接插入 `notifications` 站内通知；保留邮件通知 | 注册审核含学生姓名/班级，不再推到群聊；站内通知足够管理员处理，减少隐私外泄面 |

**注意**：重播申请的群推送仍然保留（`replay.post.ts`），只收敛了注册待审通知。

### 4.9 其他修复

| 文件 | 改了什么 | 作用 |
|---|---|---|
| `server/api/songs/public.get.ts` | 删除重复的 `submissionAnonymous` 字段（默认对象、SQL 选择、输出各一处） | 消除重复列/重复键带来的字段覆盖歧义；实际输出仍保留 `submissionAnonymous`，行为不变 |
| `server/utils/qq_music_sdk.ts` | CDN 调度/签名请求失败时不再打印完整错误对象，改为简短 `console.warn` | 降低日志噪声，避免第三方错误对象里带出请求细节/凭据片段 |

---

## 五、数据库变更

| 迁移 | 表/字段 | 是否破坏旧数据 |
|---|---|---|
| `20261018010000_add_admin_audit_log` | 新表 `AdminAuditLog` | 否 |
| `20261018013000_add_login_attempt_log` | 新表 `LoginAttempt` | 否 |
| `20261018030000_add_name_change_field` | `NameChangeRequest.field`，默认 `'NAME'` | 否，旧记录自动为 `NAME` |
| `20261018120000_add_attack_log` | 新表 `AttackLog` | 否 |

线上迁移总数 67（首版时点）；本次切换前已备份数据库，迁移在 final2 启动时执行成功。当前迁移数 98。

---

## 六、行为变化与运维影响

1. **登录会话有效期 7 天**：沿用上游策略（保留 24 小时自动续期）。
2. **密码流程需要 Turnstile**：生产已启用 Turnstile；忘记密码/重置/改密页面会出现验证组件。
   如果 Cloudflare Turnstile 故障，这三个流程会失败，但登录/浏览不受影响。
3. **注册待审不再有群消息**：管理员需看站内通知或用户管理页。
4. **公开留言待审会有站内通知**：管理员通知数可能增加，这是预期。
5. **攻击日志页需要管理权限**：`SONG_ADMIN` 看不到该菜单，接口也返回 403。
6. **解封仅超级管理员**：普通管理员只能看封禁名单，不能点解封。
7. **备份触发令牌**：当前生产未配置 `BACKUP_TRIGGER_TOKEN`，`/api/open/backup/auto`
   仍保持旧行为；建议配置后再对外使用（见第九节）。
8. **GEO_GATE / TRUST_CF_HEADER 未改动**：生产仍为 `GEO_GATE=0`、`TRUST_CF_HEADER=0`，
   与本次源码修改无关；是否开启地域闸需站长单独确认。

---

## 七、验证记录（2026-10-23）

| 项目 | 结果 |
|---|---|
| 源码构建 final2 镜像 | 成功，生产已运行 |
| 数据库迁移 | 67 个，全部成功 |
| 全量接口回归 | PASS=108 / FAIL=8；8 项均为测试脚本预期/数据问题，复核后无产品缺陷 |
| 修正 suite 回归 | PASS=18 / FAIL=0 |
| Turnstile | 登录无 token → 400；密码流程已接入 |
| 2FA / 找回密码 / 封禁解封 | 通过 |
| 管理员接口未授权 | 无 token 访问 `/api/admin/*` | 401 |
| SONG_ADMIN 越权 | 访问总览/用户/系统设置 | 403 |
| 攻击日志内部写入 | 带令牌 200，无令牌 403 |
| 生产冒烟 | 首页/登录/site-config/sys-time 全部 200 |
| 容器 | 5 个容器运行，3000/3001 仅本机监听 |
| 恢复演练 | `pg_dump -Fc` → `pg_restore` 退出码 0，核心表行数一致 |

详细用例见交接包 `09-测试与验收.md`。

---

## 八、已知残留风险（本次未改）

| 风险 | 说明 | 建议 |
|---|---|---|
| `GEO_GATE=0` | 地域闸代码可用但生产关闭；境外访问主要靠 Cloudflare WAF | 站长确认放行网段后再开启，先在 staging 验证 |
| `BACKUP_TRIGGER_TOKEN` 未配置 | `/api/open/backup/auto` 公开可触发；虽不泄露数据，但可被反复调用消耗磁盘/CPU | 配置高熵令牌，并在外部定时器 URL 加 `?token=` |
| 登录/攻击日志无自动清理 | 表会持续增长 | 增加按天清理任务（如保留 90 天） |
| 部署账号具备免密 sudo 与 docker 组权限 | 等同 root | 改用密钥登录、收紧 sudo、移出 docker 组 |
| 第三方音源 Key 硬编码 | `server/api/music/resolve-url.post.ts` 仍有 `HYW_CARD_KEY` / `YUAFENG_TX_APIKEY` | 移到环境变量并轮换；本次未改，避免影响线上取链 |
| 2FA 未强制 | `Ming`/`广播站` 管理员未开 2FA | 站长按需开启 |
| rewriter 内部令牌比较 | `/__internal/*` 用普通字符串比较而非 `timingSafeEqual` | 仅容器内网可达，风险低；后续可统一为常量时间比较 |

---

## 九、升级上游时的检查清单

1. 先备份本源码包、数据库、`.env`。
2. 合并上游后重点检查：
   - `server/middleware/zz-admin-guard.ts` 是否还在；
   - `AttackLog` / `LoginAttempt` / `AdminAuditLog` 表与 4 个迁移是否还在；
   - `server/utils/password-turnstile.ts` 是否仍被三个密码接口调用；
   - 所有登录入口 Cookie 是否仍为 6h；
   - `server/api/internal/attack-log.post.ts` 是否仍在公开白名单；
   - `server/utils/registration-notify.ts` 是否又被加回群推送；
   - `playUrl` 的 `http(s)` 校验是否被覆盖。
3. 重建镜像 → staging 回归 → 生产切换。
4. 同步 `deploy/rewriter/app-rewriter.js` 到部署目录的 `rewriter/`（rewriter 不在镜像里）。

---

## 十、回声社区（BBS）融合（2026-10-24，未部署生产）

> 分支：`community/voicehub-plus`。本节内容仅存在于本地开发分支，
> **生产仍运行 `voicehub-voicehub:final2-20261023`，未做任何变更**。

### 10.1 入口与权限

| 入口 | 位置 | 可见角色 |
|---|---|---|
| 社区信息流 | 首页第五个 Tab「社区」 | 所有登录用户（社区关闭时仅管理员/审帖员） |
| 进入审帖后台 | 信息流头部按钮 | `ADMIN` / `SUPER_ADMIN` / `REVIEWER`（且有可审板块） |
| 社区帖子审核 | 管理后台「审核」分组 | 同上（`REVIEWER` 仅此一栏） |
| 社区板块 / 称号 / 用户 / 配置 | 管理后台「回声社区」分组 | `ADMIN` / `SUPER_ADMIN` |
| 社区资料 | 账号页「回声社区」卡片 | 本人（含隐私、收藏歌曲、称号、违规与禁言状态） |

- 新增角色值 `REVIEWER`（审帖员）：权限 = 普通用户 + 审帖，`/api/admin/*` 一律 403；
  审帖接口 `/api/community/review/*` 仅 `REVIEWER`/管理员可用，且受板块分配范围限制。
- `BROADCASTER`（放歌员）仅补充角色名称与可分配项，不获得社区管理权限。

### 10.2 数据模型与迁移

新增迁移 `app/drizzle/migrations/20261024015840_community.sql`，创建 9 张表：
`CommunityBoard`、`CommunityBoardReviewer`、`CommunityTitle`、`CommunityUserTitle`、
`CommunityProfile`、`CommunityPost`、`CommunityComment`、`CommunityPostImage`、
`CommunitySettings`（单例 `id=1`，默认关闭）。迁移同时写入 4 个默认板块、
4 个默认称号与默认配置行；不修改任何既有表。

### 10.3 行为要点

- 发帖默认进入 `PENDING`，审帖通过后才出现在信息流；驳回写入站内通知并累计违规。
- 违规第 3 次自动禁言 30 天，第 6 次永久禁言；禁言期间禁止发帖、评论、上传图片。
- 管理员可重置违规、解除禁言、手动禁言（指定天数或永久）。
- 昵称展示统一脱敏为「年级班级 + 姓*名 + [称号]」，不展示头像；点击姓名可看个人页，
  收藏歌曲 / 点赞歌曲受本人隐私开关控制。
- 「附上一首歌」复用既有 `Song` 与 `Vote`：帖子内点赞直接调用 `/api/songs/vote`，
  点赞数与歌曲列表一致，不新增投票表。
- 图片：PNG/JPEG/WebP/GIF，单帖最多 9 张、单张超 3MB 自动压缩（浏览器优先，服务端 sharp 兜底），
  每日 30 张；是否允许发图由后台开关控制，关闭后上传接口与带图发帖同时拒绝。
- 阿里云内容安全（Green 2022-03-02）文本/图片审核为辅助标记：未配置密钥或接口异常时
  只转人工，绝不自动放行；命中策略可选「转人工审核」或「直接拦截」。
  图片审核需配置 `COMMUNITY_PUBLIC_ORIGIN`，否则只走人工。

### 10.4 主要文件

- 前端：`app/components/Community/*`、`app/components/Admin/Community*.vue`、
  `app/components/Account/CommunitySection.vue`；接入 `app/pages/index.vue`、
  `app/pages/dashboard.vue`、`app/pages/account/index.vue` 与语言包。
- 后端：`server/api/community/**`、`server/api/admin/community/**`、
  `server/utils/community.ts`、`server/utils/communityFeed.ts`、
  `server/utils/communityModeration.ts`。
- 权限：`server/utils/permissions.js`、`server/api/admin/users/**`、`app/composables/usePermissions.ts`。

### 10.5 本地验证记录（2026-10-24）

在便携 PostgreSQL 16 + 构建产物 `.output` 上完成：

| 项目 | 结果 |
|---|---|
| `node scripts/build.js` | 成功 |
| 社区开关 | 关闭后公开接口 403，管理员/审帖员仍可审核；开启后恢复 |
| 发帖 → 审核 | 待审不出现在信息流；通过后出现；驳回通知作者 |
| 违规阈值 | 第 3 次禁言 30 天，第 6 次永久；禁言期间发帖/评论 403；管理员重置后恢复 |
| 板块分配 | 仅分配板块 2 的审帖员只能看到并审核板块 2，越权审核 403 |
| 图片开关 | 关闭后上传 403、带图发帖 400；恢复后上传与展示正常 |
| 歌曲联动 | `/api/songs/vote` 点赞后，社区信息流 `voteCount/likedByMe` 同步 |
| 隐私 | 关闭公开收藏/点赞后，他人视角返回 `null`，本人视角仍可见 |
| 称号 | 后台创建/授予/佩戴后，信息流作者身份展示称号 |
| 阿里云配置 | 密钥保存后仅回显掩码，支持清空；未配置时不影响人工审核 |
| 响应式 | 1440×900 与 390×844 截图核对信息流、发布弹窗、审核/板块/称号/用户/配置面板 |

`nuxt typecheck` 仍有 1116 个上游既有报错（`qq_music_sdk`、`netease` 等），
社区相关文件无新增报错；构建不受影响。

### 10.6 上线前注意

1. 先备份数据库，再执行新迁移；本次迁移只新增表与默认数据。
2. 生产启用前在后台「社区配置」确认：总开关、图片开关、字数上限、阿里云密钥与命中策略。
3. 如需图片机器审核，设置 `COMMUNITY_PUBLIC_ORIGIN=https://实际域名` 并保证外网可访问
   `/api/media/{id}`。
4. 新增角色需在「用户管理」中分配；`REVIEWER` 不会出现在原有审核菜单之外。

### 10.7 独立九宫格审核服务融合（2026-10-24）

在保留原有「直连阿里云审核」的基础上，新增可选的独立审核服务 `moderation-service/`：

- **服务端**：Python/FastAPI + 进程内异步队列；调用阿里云内容安全 `MultiModalAgent`，每次请求只送 1 张图，全局 ≤10 QPS。
- **处置映射**：`PASS → APPROVED`；`MANUAL_REVIEW / API_UNAVAILABLE → PENDING`。
  后台命中策略为 `BLOCK` 且存在明确风险标签时映射为 `BLOCKED`；
  仅因图片失败 / 服务不可用导致的 `MANUAL_REVIEW` 不拦截。
- **接入开关**：`COMMUNITY_MODERATION_SERVICE_URL`。未配置或后台关闭审核时，完全走原有直连逻辑。
- **图片地址**：由 `COMMUNITY_PUBLIC_ORIGIN` 拼接 `/api/media/{id}`；未配置时审核服务收到空图片列表，按规则转人工。
- **失败处理**：调用超时、非 200、返回未知状态一律按 `API_UNAVAILABLE` 处理，帖子保持 `PENDING`，绝不自动放行。
- **后台展示**：管理后台「回声社区 → 社区配置 → 内容审核」显示独立服务是否已接入。
- **文件**：
  - 服务：`moderation-service/`（含 Dockerfile、README、31 个测试与本地端到端脚本）
  - 客户端：`server/utils/communityModerationService.ts`
  - 接入点：`server/api/community/posts/index.post.ts`
  - 配置展示：`server/api/admin/community/settings.get.ts`、`app/components/Admin/CommunitySettings.vue`

**上线前注意**：独立服务需单独部署；启用前需先部署服务并设置上述环境变量，按 VoiceHub 既有流程重建容器（`docker compose up -d`），不要使用 `docker restart`。

### 10.8 撤回/删除归档、评论审核、图片压缩与共鸣称号（2026-10-24）

**数据模型**（迁移 `20261024040756_community_archive_resonance.sql`）

- `CommunityPost` / `CommunityComment` 新增 `deletedAt`、`deletedBy`、`deleteType`（`WITHDRAW`/`DELETE`）、
  `deleteReason`、`purgeAt`；`purgeAt = 删除时间 + 30 天`。
- `CommunityComment` 新增 `status`、`moderationLabel`、`moderationDetail`、`reviewNote`、`reviewedBy`、`reviewedAt`。
  迁移会把存量评论标记为 `APPROVED`，避免升级后历史评论全部消失。
- 新表 `CommunityResonance`（`userId + threshold` 唯一），记录首位共鸣伙伴、称号、双向点赞数
  （`sentCount` / `receivedCount`）与双向歌曲快照。
- `CommunitySettings.maxImages` 默认值由 3 调整为 9。

**撤回/删除与归档清理**

- `DELETE /api/community/posts/:id`、`DELETE /api/community/comments/:id`：
  作者本人为撤回（`WITHDRAW`），管理员/审帖员为删除（`DELETE`，受板块范围限制），重复操作返回 409。
- 非作者操作会向作者写入站内通知，包含操作人身份、原因、操作时间与待删除时间。
- `server/plugins/community-archive-purge.ts` 每 6 小时清理一次过期数据；
  `GET /api/admin/community/archive` 读取时也会先清理。图片仅在不再被帖子/公告引用时物理删除。
- 信息流、帖子详情、评论列表、用户统计均过滤已删除内容；审帖员可看到未删除但未通过审核的评论。

**评论审核**

- 评论与帖子使用相同的 `PENDING / APPROVED / BLOCKED / REJECTED` 状态和独立审核服务接入；
  驳回同样累计违规并触发禁言。
- `GET /api/community/review/comments`、`POST /api/community/review/comments/:id` 提供评论审核队列。
- `POST /api/community/posts/:id/comments` 显式拒绝 `imageIds` / `images`，评论不支持图片。

**图片**

- 帖子上限 9 张；浏览器端 `app/utils/communityImage.ts` 用 Canvas 压缩超过 3MB 的静态图，
  服务端 `server/utils/communityImage.ts` 使用 `sharp` 兜底（GIF 保留动画）。
- 新增依赖 `sharp`；原始文件上限 15MB，压缩后仍超过 3MB 返回明确错误。
  运行时镜像必须实际包含 `sharp`，否则服务端兜底压缩不可用（仅前端压缩生效）。

**共鸣称号**

- 投票成功后触发 `evaluateCommunityResonance`：分别统计“我点赞对方投稿的歌”和“对方点赞我投稿的歌”，
  两个方向都达到 50 首获得「共鸣」，都达到 100 首获得「70亿个灵魂都在找同个永恒」。
- `CommunityResonance` 的唯一索引保证每个用户每个阈值只与第一位伙伴绑定；双方都会获得称号并自动佩戴。
- 已有称号时仅在低档「共鸣」可升级为高档称号，用户主动佩戴其他称号时不会被覆盖。
- 达成时写入站内消息并发送邮件模板 `community.resonance.awarded`，包含伙伴、双向点赞数与双向歌曲列表；
  账号页「回声社区」只向本人展示共鸣记录，公开个人页仍只展示称号。

**管理后台与前端**

- 新增「社区评论审核」「社区归档记录」菜单与权限（`ADMIN` / `SUPER_ADMIN` / `REVIEWER`）。
- 归档页分「归档帖子 / 归档评论」，帖子下展示全部评论（含已归档评论）及操作人、时间、待删除时间。
- 信息流与详情页为作者显示「撤回」，为管理员/审帖员显示「删除」；评论同样支持。
- 多语言（`zh-CN` / `en-US`）与移动端布局同步更新。

**验证**

- `pnpm build` 构建成功；`pnpm exec drizzle-kit check` 通过。
- `nuxt typecheck` 新增文件无报错（仓库仍存在上游既有类型报错）。
- 本机无可用 PostgreSQL/Docker，未执行真实数据库端到端；未部署生产。

### 10.9 贴内点赞与 VoiceHub 点赞资格统一（2026-10-25）

**背景**：帖子里的爱心本质是给「投稿歌曲」点赞，必须与点歌页共用同一张 `Vote` 表与同一套资格，
否则会出现「点歌页点不了、帖子却能点」或热度不一致。

- 新增 `server/utils/communitySongVote.ts`，统一判定：存在活跃学期、歌曲属于该学期、未播放、
  未进入已发布排期、非本人投稿；已点赞但资格失效时也不允许取消。
- 发帖选歌 `/api/community/songs` 返回所有已投稿歌曲（含自己投稿、已播放、已排期、非当前学期），
  并附带 `voteCount/likedByMe/isOwn` 与点赞资格原因；**选歌只要求「已投稿」**，能否点赞在帖子里单独判定。
  不可点赞的歌曲仍可附上，爱心按钮会禁用并显示原因；发帖 `POST /api/community/posts` 只校验歌曲存在。
- 信息流与详情返回 `canLike/canUnvote/likeBlockedCode/likeBlockedReason`；不满足条件时按钮禁用并显示原因。
- 点赞/取消仍调用 `/api/songs/vote`，投票数、站内通知、共鸣称号统计与点歌页完全同步。
- 内容审核不再放行任何音乐平台链接：所有网址一律按「联系方式引流」处理，分享歌曲只能使用「选歌」。
- 修复账号页「我的点赞」因缺少 `loading` 声明导致列表始终为空的问题。
- 修复邮箱解绑写入不存在的 `User.emailVerifiedAt` 字段导致 500 的问题。
- 投稿页搜索结果点赞补上「匿名 / 署名」弹窗并遵循账号页偏好；社区帖子点赞同样遵循该偏好。
- 修复社区页内层滚动容器吞掉鼠标滚轮的问题：社区页交给页面自然滚动。
- 修复后台内容区缺少 `min-h-0` 导致归档统计有数字但列表被裁掉、无法滚动的问题；归档统计卡片可直接点击切换。
- 修复选歌接口的排期子查询在部分查询下恒为 false 的问题，改为单独查询已发布排期。
- 迁移 68–70 应用成功。

### 10.10 图片安全、九宫格、归档恢复与开源前密钥治理（2026-10-25）

**图片上传/读取安全加固（回应「用户发恶意文件怎么办」）**

- 新增 `server/utils/imageSecurity.ts`：按字节魔数识别 PNG/JPEG/WebP/GIF，声明 MIME 与真实格式不一致直接拒绝；
  用 `sharp` 完整解码并校验解码像素（动图按全部帧累计 ≤40MP）、宽/单帧高 ≤12000、动图帧数 ≤300，防解压炸弹与超大图 DoS。
- 所有上传图片一律重编码为 WebP（修正 EXIF 方向、不保留 EXIF/GPS/ICC），GIF/动态 WebP 保留动画；超体积按尺寸+质量阶梯降级
  （社区输出 ≤3MB、公告输出 ≤2MB，仍超限 400）。原文件不再原样入库，polyglot/伪装图片/恶意元数据无法落库。
- `server/api/community/media.post.ts`、`server/api/admin/media/index.post.ts` 改为复用该逻辑，响应字段不变；
  新增稳定错误码 `MEDIA_IMAGE_MISMATCH`、`MEDIA_IMAGE_INVALID`、`MEDIA_IMAGE_TOO_LARGE`、`MEDIA_CONTENT_UNSUPPORTED`。
- `server/api/media/[id].get.ts`：不信任数据库里的 mimeType，按字节魔数决定 `Content-Type`；历史脏数据（伪装图片）返回 415；
  响应新增 `X-Content-Type-Options: nosniff`、`Content-Disposition: inline; filename=...`、
  `Content-Security-Policy: default-src 'none'; sandbox`、`Content-Length`，保留 `Cache-Control`。
- 权限与业务不变：帖子图片仍校验归属与数量上限（9 张），评论仍不支持图片；公告图片上传后正常显示。
- 自测：41 项（工具单测 25 + 读取接口 e2e 6 + 上传接口 e2e 10）全部通过，覆盖 EXIF/GPS 清除与方向修正、
  GIF→动态 WebP、HTML 伪装、魔数错配、伪造 IHDR 20000×20000、64MP 像素炸弹、301 帧动图、历史脏数据 415 等。

**社区体验修复**

- 图片布局改为微信式九宫格：1 张单独展示、2/4 张两列、3 张及以上三列，统一正方形缩略图，不再占满屏幕。
- 板块帖子数统计排除已撤回/已删除帖子（`deletedAt` 非空），撤回后计数同步减少、恢复后自动加回；
  个人统计、用户主页的帖子/评论计数同步排除已删除内容。
- 管理后台「社区归档记录」新增「恢复/撤回归档」：`POST /api/admin/community/archive/:type/:id/restore`（帖子/评论），
  鉴权与归档页一致，超过 30 天清理时间返回 409，恢复操作写入管理审计；前端每条记录增加恢复按钮与确认弹窗。
- 联合投稿人搜索与已选标签补充显示 `@username`（投稿页与后台编辑歌曲弹窗），姓名仍按原规则脱敏。
- 修复「编辑用户信息」弹窗中用户名输入框 `@` 图标错位（提示文案移出图标定位容器）。

**内容审核与合规（确认现状，未新增验证码）**

- 所有网址（含网易云/QQ 音乐/Spotify 等音乐平台歌曲页）一律按「联系方式引流」拦截，社区内分享歌曲只能使用「选歌」功能；
  `moderation-service/POLICY_PROMPT.md` 同步为「无例外」。
- 发帖/评论没有图形验证码，仅保留账号维度限制（上传每日 30 张、发帖审核状态等），符合「不要人机验证、保留账号限流」的要求。

**开源前密钥/凭据治理**

- 全仓库 + handoff 审计：源码本体无硬编码云密钥；`handoff/assets` 中 3 处真实凭据已脱敏（SSH 密码、analytics AUTH_PASS、TOTP_SECRET），
  报告见本地凭据审计文档（仅前缀+掩码，未入库）。
- `scripts/clear-database.js` 不再使用公开默认密码 `admin123`：必须通过 `ADMIN_INITIAL_PASSWORD`（≥8 位）初始化，
  并强制首次登录改密、不再打印明文；README 同步修正。
- `.gitignore` / `.dockerignore` 补齐 `.env*`、证书私钥、备份、密钥目录等；根与 deploy 的 `.env.example` 补齐占位变量；
  修正 `deploy/docker-compose.yml` 音源卡密环境变量名与代码不一致的问题。
- 后台「阿里云配置」等密钥字段确认符合「掩码回显、留空不修改、显式清除」语义，无需改业务逻辑。

**审核服务（进行中）**

- `moderation-service` 可在本地/内网以 Docker 运行（默认 `127.0.0.1:8000`），`/health` 返回 NORMAL；策略映射保持
  `none/low→PASS`、`medium/high→MANUAL_REVIEW`。

**验证与部署**

- `pnpm build`（`node scripts/build.js`）构建通过；镜像验证覆盖图片安全、归档恢复、板块计数与九宫格样式。

### 10.11 内容审核处置口径对齐（2026-10-25）

**背景**：站长要求「中风险及以上人工复核，低风险及以下放行」，并要求在后台配置阿里云内容安全（上海区域）。

- 直连阿里云路径（未配置独立审核服务时）此前只要命中标签就转人工，且帖子默认始终 `PENDING`，低风险内容无法自动放行。
- 修复：
  - `server/utils/communityModeration.ts` 解析阿里云返回的 `riskLevel`：`none/low` 视为通过，`medium/high` 视为命中；
    接口未返回风险等级时保持旧行为（有标签即转人工），继续「宁可多审不可漏审」。
  - `server/api/community/posts/index.post.ts`、`server/api/community/posts/[id]/comments.post.ts`：
    审核已启用且配置了阿里云密钥时，文本/图片均无命中且接口正常 → `APPROVED`；命中 → `PENDING`（`moderationHitAction=BLOCK` 时 `BLOCKED`）；
    接口异常、未配置密钥、图片无法校验（缺少公网源站地址）时保持 `PENDING` 转人工。
- 后台配置现状（生产库 `CommunitySettings`）：`moderationEnabled=true`、AccessKey 已配置（掩码回显）、
  `aliyunEndpoint=green-cip.cn-shanghai.aliyuncs.com`、`aliyunRegionId=cn-shanghai`、
  `aliyunTextService=comment_detection`、`aliyunImageService=baselineCheck`、`moderationHitAction=MANUAL`。
- 限制：内容安全接口不可用时，所有帖子按「接口异常转人工」保守处理；接口恢复后低风险内容自动通过，中高风险转人工。
  建议为审核服务配置仅具备内容安全权限的 RAM 子账号凭据。

**安全联系信息**

- 建议按 RFC 9116 提供 `/.well-known/security.txt`（Contact/Expires/Preferred-Languages/Canonical）；
  联系方式由部署方在 Nginx 层维护，不写入源码仓库。

### 10.12 修复边缘层机器人评分误封后台（2026-10-25）

**现象**：打开管理后台「攻击日志」时页面提示「检测到自动化访问，请刷新页面后重试」，多个 `/api/admin/*` 请求被边缘层（rewriter）拦截。

**原因**：边缘层机器人评分对后台常开页面持续累计 `no_input`（无鼠标/键盘输入）分数，且 `/api/admin/` 属于敏感路径，
分数超过 `BOT_BLOCK_SCORE` 后整会话被拦；后台页面轮询多个接口，数分钟后必然触发，属于误伤而非真的攻击。

**修复**（`deploy/rewriter/app-rewriter.js`）：

- `no_input` 每次会话只记一次分（新增 `s.noInput` 标记），不再随页面停留无限累加。
- `/api/admin/` 从机器人行为评分的拦截路径中移除：后台接口本身需要有效 JWT 会话，行为评分误伤风险高于收益；
  登录、用户搜索、点歌、音源等未登录/高价值接口仍保留拦截。
- 重启 rewriter 会清空内存评分；误锁的 IP 可在后台通过 trusted 白名单解除。

### 10.13 全量安全审计与加固（2026-10-25）

**审计方法**：对 `app/`、`server/`、`moderation-service/`、`deploy/` 做三轮语义审查；自建 JS/TS/Vue/Python
AST 普查器枚举危险调用点与请求源，按风险类别分诊，并与文本检索结果对账；随后由独立复核代理检查回归，
并做第二轮未覆盖高危面审查。

**加固范围（不展开技术细节）**

- 认证与会话：统一二次验证口径，补会话撤销校验、验证码阈值一致性与一次性凭据消费。
- 权限边界：角色等级比较、审帖员板块范围、只读角色放行、开放接口权限映射默认拒绝。
- 输入与上传：公开链接协议白名单、图片代理仅接受栅格图并加安全响应头、媒体资源可见性校验与短期签名、
  上传体积预检。
- 数据与备份：备份/导出统一脱敏，恢复角色白名单，邮箱绑定在验证通过后落库。
- 可用性与边缘层：社区发帖/评论与状态上报限流、SSE 连接上限、边缘端点限流与容量上限、路径归一化。
- 部署默认值：nginx 补齐 zone/变量、compose 移除默认口令、环境变量说明。
- 其他：点歌券使用加密安全随机数、请求 ID 字符集限制、邮件预览 iframe sandbox、边缘层 HTML 转义补齐。

**行为与运维影响**

- 审帖员至少分配一个板块后才能审核对应板块（未分配 = 无审核权限）。
- 非超级管理员不能修改统计代码或管理同级管理员。
- 点歌券随机长度至少 8 位。
- 社区发帖/评论新增频率限制；媒体图片按可见性鉴权；音乐状态上报与图片代理新增限流。
- compose 变体必须提供 `JWT_SECRET` / `DB_PASSWORD`；建议配置 `NUXT_PUBLIC_HOST`。
- 未配置站点外部地址时，密码重置会拒绝发信，避免使用不可信来源生成链接。

**验证结果**

- 构建成功；服务端类型检查无新增错误；测试套件相对基线无新增失败。
- Python `py_compile`、边缘层 `node --check`、compose YAML 解析通过。
- 未执行：本机无 Docker/Nginx 与数据库/Redis/浏览器环境，未做端到端运行测试。

**已知限制**

- 多实例下限流与一次性状态依赖 Redis；内存回退仅单实例生效。
- 自动备份包含恢复所需的密码哈希，建议对备份存储启用加密与访问控制。
- 媒体可见性校验新增少量查询；当前已为 `CommunityPostImage.mediaId` 补充索引。

### 10.14 社区互动增强：帖子点赞、浏览量、搜索/最热/置顶、共鸣进度与系统称号展示（2026-10-25）

- **帖子点赞**：新增 `CommunityPostLike` 表与 `POST /api/community/posts/:id/like`（切换点赞），帖子增加 `likeCount` 冗余计数；
  与「歌曲点赞」`Vote` 完全独立；作者会收到 `COMMUNITY_POST_LIKE` 站内通知（已补通知类型图标/文案）。
- **帖子浏览量**：`CommunityPost.viewCount`，详情接口按「同一用户 1 小时只计一次」（Redis 去重，不可用时退化）累加；
  信息流/详情显示浏览数。
- **信息流搜索/排序/置顶**：`GET /api/community/posts` 支持 `q`（正文/作者姓名）、`sort=latest|hot`；
  `CommunityPost.pinned` 置顶帖优先，管理员可在信息流直接置顶/取消置顶（`POST /api/admin/community/posts/:id/pin`，写管理审计）。
- **共鸣进度与系统称号**：
  - 新增 `GET /api/community/resonance/progress`：按「我点赞 TA 投稿数 / TA 点赞我投稿数」双向统计，给出最接近达成的伙伴、
    下一档门槛与还差数量；账号页「回声社区」新增共鸣进度卡片（进度条 + 两个方向数量）。
  - 后台「社区称号」页会预先展示系统称号「共鸣」「70亿个灵魂都在找同个永恒」（含双向门槛与系统徽标），
    系统称号禁止手动编辑/删除（接口层也做了拦截）；称号只在有人真正达成双向 50/100 时授予。
- **迁移**：`20261025035301_cute_lionheart`（新增 CommunityPostLike 表、CommunityPost 的 viewCount/pinned/likeCount 字段）。
- 迁移数 73（本节时点）。

### 10.15 社区剩余功能全量落地：举报/拉黑/申诉、评论楼中楼+@、通知中心、审核看板、成就、广播联动、媒体去重（2026-10-25）

**数据模型**（迁移 `20261025041356_good_lockjaw`、`20261025044521_luxuriant_prowler`）

- 新表 `CommunityReport`（举报，唯一约束 reporter+target）、`CommunityBlock`（拉黑）、`CommunityAppeal`（申诉）。
- `CommunityComment.parentId`（楼中楼一层）、`CommunityProfile.shadowBanned`（影子封禁）、
  `CommunitySettings.reportAutoHideThreshold`（举报达阈值自动隐藏，默认 5，0=关闭）、
  `MediaAsset.sha256`（图片去重）、`CommunityPost.contentHash`（重复内容检测）。
- 索引：`CommunityPost_author_hash_idx`、`MediaAsset_sha256_uploader_idx`、`CommunityComment_parent_idx` 等。

**举报 / 拉黑 / 申诉**

- 用户端：帖子卡片、评论、个人主页均可举报（原因分类+补充说明）；举报达阈值自动把内容转待审并通知管理员；
  个人主页可拉黑/取消拉黑，双向屏蔽对方内容（信息流与评论同时生效）；帖子/评论/禁言可提交申诉。
- 管理端：新增「举报与申诉」页面（`/api/admin/community/reports|appeals`），支持隐藏/删除/驳回/影子封禁/
  恢复内容/解除禁言，处理结果通知当事人并写管理审计；审帖员现在可访问社区管理子路径（接口内部仍校验角色/板块）。
- 影子封禁：被处理用户内容仅本人与管理员可见，不影响其正常发帖。

**评论楼中楼 / @ 提醒 / 通知中心**

- 评论支持回复（一层楼中楼），评论列表返回 `threads` 树与 `parentId/replyTo/mentionNames`；支持 `@用户名`/`@姓名`（单条最多 5 人）。
- 通知：`COMMUNITY_COMMENT_REPLY`、`COMMUNITY_MENTION`、`COMMUNITY_POST_LIKE`、举报/申诉处理结果等类型；
  新增通知中心组件（铃铛红点、全部/社区/歌曲/系统分类、仅看未读、游标加载更多、全部已读、点击跳转）。
  新增 `GET /api/notifications/unread-count`、`GET /api/notifications/list`、`POST /api/notifications/read-all`（分类可选）。

**审核运营看板 / 用户成就 / 广播联动 / 反滥用**

- 后台新增「社区数据看板」：待审帖子/评论/举报/申诉、今日已审、平均审核耗时、近 7 天趋势、审帖员工作量；
  支持批量通过/驳回（帖子与评论，条件更新防并发、驳回按条累计违规、审计与通知）。
- 个人主页新增成就卡片：活跃等级（1-10 级）、称号徽章、帖子/评论/收到的帖子点赞/歌曲点赞、共鸣达成数。
- 社区侧栏新增「正在播放」卡片：优先播控端上报的实时状态（5 分钟 TTL），否则按已发布排期推断，无数据时展示下一首；
  接口异常返回 `playing:false` 不报错。
- 反滥用：媒体图片按 SHA-256 去重（同一上传者重复图片复用已有记录，不重复占库）；
  发帖正文规范化 hash，同一作者 10 分钟内重复内容直接拒绝；配合已有的发帖/评论频率限制、举报阈值自动隐藏、影子封禁。

**已知限制**

- 「正在播放」的实时性依赖播控端上报 `/api/music/state`（目前仅鸿蒙播控端会上报）；普通浏览器播放不会出现在卡片中，
  无实时状态时退回按排期推断（无法得知播到第几首）。内存态单实例有效，多实例需改 Redis/DB 持久化。
- 媒体仍为数据库 base64 存储，本次只做内容去重；对象存储+CDN、缩略图生成属于基础设施改造，尚未实施。

---

### 10.16 音乐链接解析链路优化（2026-10-31）

- `server/api/music/resolve-url.post.ts`：新增匿名解析结果缓存（约 45 分钟）、并发请求去重与失败兜底；缓存仅覆盖无需登录态的公开解析结果。
- 统一 `MUSIC_SRC_*` 系列环境变量；解析时按 `musicId` 回查 `Song` 补齐 `title/artist`；检索支持多组关键词与多个 `type`；官方源不可用时降级到免费源。
- `server/api/music/resolve.post.ts`：主链路增加备用解析服务兜底，原有解析链路保留。

### 10.17 官方登录态音源与「正在播放」状态（2026-11-07）

- `app/utils/musicUrl.ts`：移除 VIP 门槛判断；存在 QQ 音乐登录态时优先 QQ 官方解析，存在网易云登录态时优先网易云官方解析，未登录时走公共解析链路。
- `server/utils/nowPlayingLive.ts`、`server/api/music/state.post.ts`、`server/api/community/now-playing.get.ts`、`NowPlayingCard.vue`：实时状态改为双槽（放歌员上报 / 匿名播控端），按角色判定放歌员并优先采用其上报，再退回排期推断；不再依赖固定账号 ID。

### 10.18 社区图片展示、评论分页与媒体缓存隔离（2026-11-07）

- `app/components/Community/CommunityFeed.vue`：单图改为按原比例完整显示（`object-fit: contain`、解除方形裁切），多图保持九宫格与点击查看原图；评论新增「加载更多」状态与交互。
- `server/api/community/posts/[id]/comments.get.ts`：顶层评论改为 `limit/beforeId` 游标分页并携带全部回复，返回 `hasMore/nextCursor`；不传分页参数时保持原有全量返回，向后兼容。
- `server/api/media/[id].get.ts`：公开图片使用长周期公共缓存头；私有图片与匿名不可见内容使用 `private, no-store`，避免越权内容进入共享缓存。
- 缓存按「公开媒体 GET、无登录 Cookie、无版本号参数」命中；服务端增加媒体本地缓存层。

### 10.19 依赖基线、审核服务运行时与找回密码策略（2026-10-27 ~ 2026-11-07）

- 第三方依赖与内容审核服务运行时同步至最新稳定版本，清理未使用依赖；均通过构建与类型检查。
- `server/api/auth/forgot-password.post.ts`、`server/utils/rateLimiter.ts`：放宽找回密码请求的 IP / 账号维度频率限制；重设链接有效期、重设提交次数与人机验证等其余策略保持不变。

### 10.20 游客板块可见性、归档收权与概览状态修复（2026-11-11）

**游客板块可见性（按板块独立开关）**

- `CommunityBoard` 新增 `allowGuestView` 布尔列（默认关闭，迁移 `20261111121305_community-board-guest-view.sql`）：管理员可在后台板块管理中按板块开启「游客可见」，开启后未登录访客可只读浏览该板块的已通过帖子（含评论与图片查看/下载），不能发帖、评论或点赞；未开启板块对游客完全不可见。
- 三条读取链路同步收紧，防直链绕过：帖子列表（`posts/index.get.ts`）按游客可见板块白名单过滤（`boardId` 参数与白名单取交集）；帖子详情（`posts/[id].get.ts`）与评论列表（`posts/[id]/comments.get.ts`）对禁看板块按 404 处理，不泄露存在性；板块列表（`boards.get.ts`）对游客只返回开启开关的板块。
- 白名单实现位于 `server/utils/community.ts`（`getGuestVisibleBoardIds` / `isBoardGuestVisible`），与既有游客只读框架（`COMMUNITY_GUEST_USER` 占位、游客浏览量去重）复用同一口径。
- 后台板块管理（`CommunityBoards.vue` + `boards` 三个 admin 端点）：卡片新增「游客可见/仅登录可见」快捷开关，编辑弹窗新增开关与说明文案；配置入口维持 ADMIN/SUPER_ADMIN 权限（`requireCommunityAdmin`）不变。

**社区归档记录收权（仅管理员可见）**

- 「社区归档记录」栏目从审帖员（REVIEWER）菜单移除，仅 ADMIN/SUPER_ADMIN 可见（`usePermissions.ts` 两处角色列表同步修改）。
- 后端同步收紧：`archive.get.ts` 与 `archive/[type]/[id]/restore.post.ts` 由 `requireCommunityReviewer` 改为 `requireCommunityAdmin`，前端隐藏之外接口层也拒绝审帖员访问。
- 「举报与申诉」保留给审帖员：前端菜单入口（`community-reports`）与后端 `requireCommunityReviewer` 鉴权链路均不回收，审帖员仍按板块范围处理举报与申诉。

**数据概览系统状态修复（放歌员/歌曲管理员）**

- 修复回归：2026-10-23 将 `/api/system/status` 收紧到仅管理员后，放歌员（BROADCASTER）与歌曲管理员（SONG_ADMIN）打开数据概览时数据库/API 全部显示「异常」并标记离线（实际系统正常）。
- 现对这两类角色返回受限载荷（`status: 'ok'` + `database.connected`），足以渲染概览状态；连接池、实例 ID、进程内存等内部细节仍仅管理员可见，数据库探测异常按「不可达」返回而非 500。

**验证**

- 新增策略测试 `tests/server/community-guest-view-policy.test.ts`（9 项）：归档收权、举报申诉保留、游客可见 schema/迁移/三条读取链路接入、后台读写链路、双语词典键一致、系统状态受限载荷不含内部细节。
- 本机验证：eslint 0 error（改动文件）、单测 421/421 通过、`nuxt build` 通过。

### 10.21 列表曝光计入浏览量、后台审帖/归档改用缩略图（2026-11-13）

**曝光即浏览**

- 新增 `server/api/community/posts/views.post.ts`：批量上报「卡片在视口内停留达标」的帖子 ID（单次最多 40 条），据此累加 `viewCount`。原先只有打开帖子详情才计数，列表里刷到但不点开的阅读量完全丢失。
- 登录用户按 `userId + postId` 永久去重；游客按签名 Cookie `vh_cid` 派生的哈希 + 小时桶去重（`server/utils/guestView.ts` 新增 `recordGuestViews` / `getGuestRateKey` / `hashGuestId`），同一游客同一小时内重复曝光只计一次。
- 限流键 `community_view:guest:<hash>` / `community_view:user:<id>`，阈值 300 次/分钟；触发限流时 **fail-open**（不返回 429），避免计数接口异常影响正常浏览。
- 该端点加入游客白名单（`server/utils/auth-route-policy.ts`），未登录访客的曝光同样计数；响应不返回任何他人信息，仅回执已记账条数。
- 前端 `CommunityFeed.vue`：卡片带 `data-post-id`，`IntersectionObserver`（threshold 0.5）叠加停留时长判定，达标的 ID 进批次队列后统一上报；列表异步渲染场景用 `MutationObserver` + `watchRenderedCards()` 补齐观察（重试上限 20 次，300ms 兜底），避免懒加载卡片漏计。
- 上报失败静默降级（`flushPostViews().catch(() => {})`），不打断浏览、不弹错误提示。

**后台缩略图**

- 审帖页（`Admin/CommunityReview.vue`）与归档页（`Admin/CommunityArchive.vue`）统一改用 `image.thumbUrl ?? image.url`，列表不再加载原图；`archive.get.ts` 补充返回 `thumbUrl`（`/api/media/<id>?variant=preview`）。
- 后台图片查看器仍取原图，管理员审阅需要看清细节，属有意保留。

### 10.22 站点自备素材改由边缘层直读宿主目录（2026-11-13）

- 现象：每次重建镜像后学校 Logo 变破图，`/images/校徽.png` 返回 404。
- 根因：校徽、站徽等素材按「不入库」策略被 `.gitignore` 排除，因此不在构建上下文内；Nitro 的静态资源清单在构建时固化，事后把文件拷进容器也仍然 404，重建即丢。
- 方案：Nginx 增加 `location ^~ /images/ { root <素材目录>; try_files $uri @vh_images_fallback; }`，优先读宿主素材目录，未命中再回源到应用；两条分支统一 `Cache-Control: public, max-age=604800` 并关闭 access_log。
- 效果：素材与镜像解耦，重建、回滚镜像都不再影响 Logo；新增素材只需放到宿主目录，无需重新构建。
- 注意：`/images/` 下的文件不再随镜像发布，迁移环境时需单独同步该目录。

### 10.23 PWA 预缓存只保留静态资源（2026-11-14）

- 现象：手机端 PWA（独立窗口）偶发整页「500 / 加载失败」，服务器侧查不到对应 5xx 请求。
- 根因：Service Worker 预缓存了 179 项，含 HTML 与全部 JS/CSS。发版后 chunk hash 全量变化，旧页面（或旧 SW 返回的旧 HTML）去加载已被删除的旧 chunk，模块导入失败，请求根本到不了服务器。
- 改法：`nuxt.config.ts` 的 `workbox.globPatterns` 收窄为 `**/*.{png,svg,ico,woff2,webp,jpg,jpeg}`，业务代码（js/css/html）一律不预缓存，全部走网络，始终取当前版本；同时显式开启 `skipWaiting` / `clientsClaim` / `cleanupOutdatedCaches`，新 SW 安装后立即接管并清理旧预缓存条目。
- 影响：预缓存条目由 179 项降至 16 项（图标、主题 SVG、备案图、构建元信息）。**代价是 PWA 不再支持完全离线打开**——断网时无法进入应用；在线体验与发版一致性优先。
- 已装机的旧版本仍需用户刷新或重开一次才能换上新 SW；换新后不会再出现发版即白屏的问题。

### 10.24 扫码登录「手机确认成功但页面未登录」修复（2026-11-14）

**现象**：站内账号已登录（登录管理里有设备记录），投稿页点了「立即登录」并用网易云 App 扫码确认，手机提示成功，但页面仍停留在未登录状态，`localStorage` 里也没有 `netease_cookie`。

**根因 1：二维码三步落在不同出口 IP**

出口 IP 伪装按种子确定性选 IP，扫码链路原以 unikey 作种子：

- `login/qr/key` 阶段还没有 unikey → seed `qr:default` → IP A
- `login/qr/create`、`login/qr/check` 有 unikey → seed `qr:<unikey>` → IP B

网易云在 `qr/key` 时记录了 unikey 的归属，后续用另一个 IP 查询会被判为异地，扫码确认后返回失效（而非 803 成功）。原注释声称「保证三步同地区」，实现上做不到。

改为以**访客真实 IP** 作种子（`x-real-ip` / `x-forwarded-for` 首段）：同一人的 key/create/check 必然同 IP，不同访客天然隔离；不再依赖 unikey，`pickRawValue` 随之删除。

**根因 2：803 响应只出现一次，丢包即永久丢失**

网易云的 `login/qr/check` 只在返回 803 的那一次响应里带 cookie，此后 unikey 被消费，再查只会返回 800。实测日志里条码确认时刻出现了网关 502/504（rewriter 到应用的 keepalive 抖动），前端那次响应丢失后，cookie 再也拿不回来。

- 服务端：803 成功时按 unikey 暂存 cookie（TTL 5 分钟、上限 200 条）；后续同一 unikey 若返回非 803，直接回放为 803 + 原 cookie。其它二维码互不影响。
- 前端：`checkStatus` 遇到非 2xx 或非 JSON（网关错误页）不再当成二维码状态处理；失败后 1.2 秒补查两次，比等下一轮 3 秒轮询更容易抢在失效前拿到结果。

**验证**

- 策略测试新增/更新 7 项：扫码三步同 IP、不同访客不同 IP、key 传参形式不影响 IP、IPv6 访客三步一致、畸形 IP 头退回默认种子、803 丢包后可回放（且不影响其它二维码）、并发重试不丢结果。全量单测 489/489 通过。
- 补发缓存不做「命中即删」：前端重试与 3 秒轮询可能并发，先到的 803 若删掉缓存，后到的 800 会把成功状态覆盖成「已过期」。改为按 TTL（5 分钟）统一回收，写入侧设 500 条上限兜底。
- eslint 改动文件 0 error。

### 10.25 运维看板新增「时段峰值在线人数」（2026-11-14）

**需求**：看板原本只有一个「实时访问人数」，只能看到当下有多少人在线，看不到这个时段最热闹的时候有多少人。现在在同一个卡片里加一行峰值，跟随顶部的「24 小时 / 一周 / 一月 / 一年 / 全部」切换。

**为什么需要落库**：实时在线人数的数据源是 Redis ZSET（`online:presence`，member 为 IP 的 sha256，score 为请求时刻），只保留**近 5 分钟滑窗**，过期的成员会被惰性清理。也就是说历史峰值在 Redis 里查不到，只看得到「现在」。要支持任选时间段，必须自己留时间序列。

**实现**

- 新增表 `OpsBoardOnlineSample`（`bucketAt` bigint 主键 = 分钟桶起点的 epoch 毫秒，`online` int）。用 epoch 毫秒而不是 timestamp 是有意的：无时区 timestamp 在容器 `TZ` 变化时读回会有整体偏移，bigint 没有这个问题。
- 新增插件 `server/plugins/online-peak-sampler.ts`：每 60 秒读一次 `ZCARD online:presence`（窗口内去重 IP 数），按分钟桶 upsert（`ON CONFLICT DO UPDATE`，多实例或重启后补写都幂等）；保留 365 天（正好覆盖「一年」区间），每天清一次更早的采样。Redis 不可用时该分钟直接跳过、不写 0——写 0 会在曲线上造成假低谷，也无法与「确实没人」区分。
- `server/api/ops-board/realtime.get.ts` 增加 `peak: { online, at, since, range, sampleMinutes }`：按 `?range=` 过滤后取 `online` 最大的那条（并列取最早），另查一次全表最早采样时间作为 `since`。两次查询互不依赖，并行发出，各自包 `safeQuery`——表未迁移或任一查询失败只让峰值降级为 `null`，不影响实时人数与 QPS。
- 前端 `OnlineNow.vue`：在线人数下方新增「{时段}峰值 47 人 / 09:31 出现」。区间内无采样时显示「统计自 09:58」而不是 0，采样尚未产生数据时显示「采样启动中」。格式化逻辑抽到 `format.js` 的 `formatMomentShort` / `describePeakOnline`，便于单测跨天与时区。

**口径**

- 与实时卡片完全一致：同一个 Redis ZSET、同一个 5 分钟窗口、同样按 IP 去重，所以「峰值」不是另一套算法算出来的数。
- 粒度 1 分钟。在线人数本身是 5 分钟滑窗，变化平滑，1 分钟取样足以还原峰谷；极端瞬时尖峰（持续不到 1 分钟）可能被平滑掉。
- 校园 NAT 下多人共用一个出口 IP 会低估，这一点与实时人数相同，不是本次引入的偏差。

**运维注意**

- 采样从本次部署开始积累，此前的历史无法补（Redis 里本就没有留存）。`since` 字段会告诉使用者统计从什么时候开始，避免把「没有数据」误读成「当时没人」。
- 一年约 52.5 万行、约 20MB，量很小；保留期到了由插件自动清理。横向扩容多实例会重复采样同一分钟，但 upsert 幂等，不影响结果。
- Redis 中断期间缺失的分钟桶会永久留空，不会事后补采（ZSET 里本来就没有那段时间的数据）。`since` 只代表最早一条采样，不代表中间没有空档。
- 不加 `(bucketAt, online)` 复合索引：实测 57.6 万行下，24 小时区间查询 0.3ms（主键范围扫描 1439 行），全部区间 16ms（并行顺序扫描），远低于看板 10 秒轮询的容忍度；每分钟一行的写入不值得为它多维护一个索引。

**验证**

- 临时 PostgreSQL 实测：迁移 SQL 可直接执行；同分钟重复 upsert 覆盖不新增行；`order by online desc, bucketAt asc limit 1` 返回的峰值与时刻符合预期；空区间返回 `null`（不返回 0）；清理条件按保留期删除。
- 性能实测（临时库造 57.6 万行）：24 小时区间峰值查询 0.3ms，全部区间 16ms，`since` 查询 0.04ms。
- 新增单测 10 项（`tests/frontend/opsBoard-peak.test.ts`）：当天/跨天/跨月的时刻格式、非法时间戳、有峰值/无采样/接口降级三种文案，以及接口按区间取峰值、采样周期与 unref、迁移建表三处静态守卫。全量 499/499 通过。
- eslint 改动文件 0 error；`nuxt build` 通过，产物中确认采样插件、峰值查询与新文案均已打包。

### 10.26 站点配置改为按请求隔离，修水合不一致（2026-11-15）

**现象**：浏览器控制台在 SSR 页面（登录页页脚、首屏标题）出现 `Hydration text content mismatch`，同一段文案服务端渲染成默认值、客户端渲染成库里的真实配置；同时 `AudioPlayer` 反复刷 `Write operation failed: computed value is readonly`。

**根因**

- `useSiteConfig` 把站点配置存成**模块级 `ref()`**。模块级状态在 Node 侧是所有请求共享的同一份，SSR 期间谁先写入谁生效：先到的请求把配置灌进去，后到的请求读到的可能仍是默认值；客户端又会自己 fetch 一次真实配置，于是首帧与服务端 HTML 对不上。
- `AudioPlayer.vue` 的模板写了 `ref="progressBar"`，而 setup 里 `progressBar` 是个 `computed`（且指向一个从未绑定的 `playerControlsRef`）。Vue 3.5 的模板 ref 会尝试 `progressBar.value = el`，写只读 computed 直接告警，元素也没存下来。
- `AnnouncementBar.vue` / `AnnouncementManager.vue` 用了 `<Icon>` 但没 import，组件解析失败（图标渲染成空）。
- 首页给 `SongsScheduleList` 绑了 `@semester-change`，该组件既没声明 emits 也不触发（只剩无用的 CSS），事件落到 fragment 根上告警。

**改法**

- `useSiteConfig` 改用 `useState`：`site-config` / `site-config-loaded` / `site-config-loading` 三个键随请求隔离，并由 payload 带到客户端；`setSiteConfigData` 移进组合式内部随返回值导出，避免在 setup 外调用 `useState`。
- `AudioPlayer`：模板 ref 改名 `progressBarEl`，删掉从未绑定的 `playerControlsRef` 与多余的 computed，直接取元素。
- 两个公告组件补 `import Icon from '~/components/UI/Icon.vue'`；首页去掉无效的事件监听。

**验证**

- dev 环境 Playwright 探测 `/`、`/login`、`/forgot-password`、`/reset-password`、`/legal/privacy`：0 水合告警、0 控制台错误。
- 受保护路由（未登录直达 `/ops-board` 等）仍会打一条 `Hydration completed but contains mismatches`：服务端按既有设计不做鉴权渲染、客户端守卫再跳登录页，属既有行为（改动前的镜像同样复现），本次未改动。
- 全量单测 585/585 通过；`nuxt build` 通过。

### 10.27 听歌识曲麦克风被安全策略阻断，识曲稳定性补齐（2026-11-16）

**现象**：点歌页「听歌识曲」点开即失败，浏览器直接报权限拒绝，连授权弹窗都不出现。

**根因**：`deploy/nginx/voicehub.conf` 的 `Permissions-Policy` 把 `microphone` 设成 `()`，等于对本站所有帧禁用麦克风，`getUserMedia` 必然抛 `NotAllowedError`。

**改法**（移植上游 `6aeb971` / #681）

- `Permissions-Policy` 改为 `microphone=(self)`：本站可用，跨源页面仍禁用。
- `public/audio-match/rec.js`：录音缓冲区按剩余长度截断写入，避免采样数不是整块时越界丢数据；补 `stop` 指令与实际采样率换算。
- `public/audio-match/afp.js`：指纹生成的稳定性修复。
- `RequestForm.vue`：把 `getUserMedia` 提前到点击事件内（先授权、再加载脚本），失败按 `NotAllowedError` / `NotFoundError` / `NotReadableError` 分别提示；会话与录音都加 id 校验，关闭重开、停止重录时丢弃上一轮排队的消息；离线重采样到 8kHz 后再生成指纹；请求加 20s 超时与 `AbortController`。
- 中英文文案补 `microphonePermissionDenied` / `microphoneNotFound` / `microphoneBusy`，`audioMatchInitFailed` 改为不误导的「请重试」；顺带补齐英文缺失的 `selfLikeDisabled`。

**验证**

- 新增 `tests/frontend/audio-match.test.ts`（40 项）：Worklet 采样率与末尾采样、会话隔离、错误分类、词典键一致、脚本/模板可编译。
- 全量单测 625/625 通过；`nuxt build` 通过。
- 无头浏览器 + 伪麦克风实测：点开弹窗 → 麦克风已连接 → 开始识曲 → 录音 → 生成指纹，全程无控制台错误。

### 10.28 找回密码第二步总是「人机验证失败或已过期」（2026-11-16）

**现象**：找回密码走到第二步（补全邮箱、发送重置邮件），Turnstile 显示「成功!」，点发送却报「人机验证失败或已过期，请重试」。

**根因**：Turnstile token 是一次性的，两步表单各验一次等于对同一个 token 二次核销：

1. 第一步 `POST /api/auth/forgot-password` 已经用 token 换过一次 `siteverify`，Cloudflare 侧该 token 作废；
2. 第二步又拿客户端手里的 token 去验，Cloudflare 直接返回 `success:false`（`timeout-or-duplicate`），页面只能报「已过期」。

另外发现验证码组件存在渲染竞态：容器由 `v-if` 渲染，配置到位时 `containerRef` 还没挂上，`renderWidget()` 直接返回且之后没有触发点，部分设备上验证码永远不出现；组件卸载时未清空 `widgetId`，重新挂载后也不再渲染。

**改法**

- 第一步验过 Turnstile 后签发 10 分钟的 HMAC 票据（绑定账号，密钥由 `JWT_SECRET` 派生），第二步凭票放行，不再要求第二次人机验证；票据失效时接口回退到正常验码，前端收到 `AUTH_CAPTCHA_*` 自动退回第一步重验。
- `TurnstileWidget`：改为 `flush: 'post'` 并同时监听 `containerRef`，容器挂载后再渲染；`onUnmounted` 清空 `widgetId` 与重试计数。
- 页面提交加同步重入守卫（`if (loading.value) return`），避免连点把同一个 token 用两次。
- 校验失败时打印 Cloudflare `error-codes`（不落 token 与密钥），便于后续定位。

**验证**

- 新增 `tests/server/password-reset-ticket.test.ts`（6 项）：绑定账号、大小写/空格归一、10 分钟过期、篡改载荷与签名、空值。
- 全量单测通过；`nuxt build` 通过。
- 线上复核：`siteverify` 用生产密钥 + 伪造 token 返回 `invalid-input-response`，确认密钥本身有效、网络可达，排除配置错误。

### 10.29 找回密码第一步报「请完成人机验证」（2026-11-16）

**现象**：Cloudflare Turnstile 控件已经显示「成功!」，点「下一步」仍提示「请完成人机验证」，第一步就过不去。

**根因**：Turnstile 从校验完成到 `callback` 触发之间有几百毫秒到几秒延迟。用户输入完账号名立刻点按钮时，`v-model` 里还是空字符串，请求带着空 token 发出去，被服务端判为未完成人机验证；等错误显示出来，控件那边刚好走到「成功」，于是出现「成功 + 报错」并存的画面。

**改法**

- `TurnstileWidget` 暴露 `getToken()`（读 `turnstile.getResponse`）与 `isReady()`，不再只依赖 `callback` 一个来源。
- 提交前先主动取 token，取不到再短轮询最多 8 秒，空 token 不再发出去。
- 超时按控件状态分流：控件已渲染 → 挂起本次提交并提示「稍候再试」，token 一到自动续跑，用户不用再点；控件未渲染 → 提示刷新页面并 reset 控件。
- token 到位时清掉临时提示，避免成功状态与报错并存。

**验证**

- 本机对照（测试 sitekey，Cloudflare 请求注入 3 秒延迟 + 页面加载后立即点击）：
  - 旧镜像：请求体 `turnstileToken: ""`，返回 400 `AUTH_CAPTCHA_REQUIRED`，复现线上现象；
  - 新镜像（正常网络 + 立即点击）：请求体带真实 token，返回 200 进入第二步。
- 全量单测 631/631 通过；eslint 0 error。

### 10.30 找回密码第一步永远「请完成人机验证」（2026-11-16）

**现象**：找回密码页人机验证要么不出现，要么显示「验证失败 / 疑难排解」，点「下一步」后端回「请完成人机验证」；登录页同样配置却一切正常。

**根因**：生产链路里有一层 `voicehub-rewriter`（node 反代），会给页面注入 `/__vh.js`，其中自带一套 Turnstile 兜底实现，与 Vue 里的 `TurnstileWidget` 抢同一个 sitekey：

1. `tsInit()` 只对 `/forgot-password`、`/change-password`、`/reset-password`、`/account` 生效（**不含 `/login`**，这就是登录页一直正常的原因）。它找不到页面上的验证码字段时，会自己插一个 `#vh-ts-host` 再 `turnstile.render`，于是同一页面存在两个 widget，Cloudflare 侧报 `600010` / `300010`、控制台出现 `Turnstile already has been loaded`。
2. 更致命的是它劫持了 `window.fetch`：`POST /api/auth/forgot-password` 时用兜底 widget 的 token 调 `withToken(init, tk)` 覆盖请求体。前端组件其实已经拿到了正确 token，但兜底 widget 没被用户操作过、`tsGet()` 4 秒超时后返回空串，**请求体的 `turnstileToken` 被改写成 `""`**，后端自然判定「请完成人机验证」。
3. 兜底的 `error-callback` 会往页面里插 `#vh-ts-err`「人机验证加载失败，请刷新页面后重试」，也就是用户截图里那句提示。

**改法**

- `deploy/rewriter/app-rewriter.js`：`tsInit()` 直接返回 `false`，兜底不再初始化、不再插入 `#vh-ts-host`；`fetch` 拦截分支去掉 `withToken`，不再覆盖前端已带上的 token（保留原有 HMAC 签名头）。生产已热更并重启 rewriter。
- `forgot-password.vue`：控件改成 `v-if="showTurnstile" v-show="step === 1"`，步骤切换只隐藏不卸载，避免反复销毁让 widget 失联；进入第二步只清 token，退回第一步再 `reset()`；失败分支 `await nextTick()` 后再 reset，与登录页 `LoginForm` 写法一致。
- `TurnstileWidget.vue`：保持原实现不动，仅在 `error-callback` 打印 Cloudflare 错误码。
- `useSiteConfig.js`：`/api/site-config` 拉取失败时不再把 `isLoaded` 置真（之前一次 403 就会让验证码开关整个会话失效），改为记录失败时间、30 秒冷却后允许重试，错误信息带上 HTTP 状态码。

**验证**

- 生产复核：页面只剩一个 Vue 控件（`cf-turnstile-response` 计数 1），`#vh-ts-host` 与 `#vh-ts-err` 均已消失，`__vh.js` 不再含兜底初始化。
- 全量单测 631/631 通过；`eslint` 0 error；`node --check` 通过。

**遗留**

- 该兜底原本是为「前端没有验证码控件」的老页面准备的，现在前端已全覆盖，建议后续整体移除 `tsInit` 相关代码，而不是长期靠提前 return 关闭。

### 10.31 彻底移除反代里的兜底 Turnstile（2026-11-16）

10.30 只是让 `tsInit()` 提前 `return false`，整套兜底代码（约 100 行）连同 `#vh-ts-host` / `#vh-ts-err` 的样式与轮询仍然躺在 `__vh.js` 里，既占体积也留隐患（任何人只要把 `tsReady` 复位就能把它重新激活）。

**本次删除**

| 删除项 | 说明 |
|---|---|
| `tsReady / tsToken / tsWaiters / tsErr` | 兜底验证码的全局状态 |
| `loadTs()` | 动态插入 Cloudflare `api.js`（前端组件自己会加载） |
| `tsFail()` / `tsField()` / `mountTs()` | 兜底错误提示与自行 `render` 的逻辑 |
| `tsInit()` / `tsGet()` | 读取 `/api/site-config` 并等待 4 秒取 token |
| `withToken()` | 把 token 写进请求体（就是覆盖前端 token 的元凶） |
| `maybeMountTs()` + `setInterval(...,1200)` | 每秒轮询挂载 |
| `var of2` 两行重复声明 + 空壳 `window.fetch` 覆盖 | 历史死代码 |
| fetch 拦截里的 forgot/change/reset 专用分支 | 两个分支完全一样，收敛成一句 `return send(...)` |

保留：`hmac` / `x-vh-*` 签名头、`__bh` 密钥交换、`__vhTextFix`（账号页文案）、`dns-prefetch` + `preconnect` + `preload`（前端组件确实用 `?render=explicit`，预加载命中）。

**结果**：`__vh.js` 从 20.6KB 降到 14.3KB，`fetch` 拦截只做签名、不读写请求体。

**验证**

- 本地起独立实例（`PORT=3102`，指向上游 3000）：页面 200、`__vh.js` 内 `tsInit/tsGet/withToken/vh-ts-host/vh-ts-err/maybeMountTs` 全部 0 处，`hmac/x-vh-sig/__vhTextFix` 各 1 处。
- 真实浏览器（captcha 已开、sitekey 指向生产）：`.turnstile-widget` 存在且 `cf-turnstile-response` 计数 1，`#vh-ts-host`、`#vh-ts-err` 均不存在，控制台只剩 `110200`（127.0.0.1 未在 Cloudflare 白名单，属预期）。
- 生产：替换后 `docker restart voicehub-rewriter`，`__vh.js` 14.7KB、版本号 `1jfuu69` 自动变化（`VH_JS_VER` 是内容 hash，缓存自然失效），`/forgot-password`、`/api/site-config` 均 200。

### 11.1 发码按钮条款拦截统一 + 歌词繁简统一（2026-11-17）

**发码按钮死锁（移植上游 `f712329e`）**

- 现象：`legalConsentDisplayMode === 'modal'`（弹窗确认条款）且尚未勾选时，发码按钮 `:disabled="loginTermsBlocked …"` 被永久禁用，但弹窗模式本应在提交时才弹窗确认、不拦截入口，导致无法发码、无法注册/登录。
- 修复：新增 `legalConsentEntryBlocked = loginTermsBlocked && legalConsentDisplayMode !== 'modal'`，把所有认证入口（发码、提交、OAuth 快捷登录、WebAuthn、OAuth 按钮）的禁用判断统一到该计算属性，消除 5 处内联重复与遗漏。
- 测试：新增 `tests/frontend/auth-legal-consent-entry.test.ts`（4 项：弹窗不拦截、复选框拦截、未启用/绑定不拦截、发码按钮复用统一条件）。

**歌词跨来源匹配繁简统一（移植上游 `06642eaf` 的核心改动）**

- 现象：同一首歌网易云返回简体、QQ 音乐返回繁体时，`lyricMatchQuality` 的正文相似度会把两者判为内容不一致，影响高阶歌词升级判定。
- 修复：把归一化抽成纯函数 `app/utils/lyric/lyricNormalize.ts`，在 NFKC / 小写 / 去标点前先做 `toSimplifiedChinese`（复用 `song-name-normalize` 既有实现）；`lyricMatchQuality` 改为引用它，行为不变、可单测。
- 测试：新增 `tests/frontend/lyric-match-normalize.test.ts`（4 项：繁简一致、标点大小写归一、真实差异不掩盖、空串安全）。

**验证**

- 全量单测 639/639 通过；`eslint` 0 error；`nuxt build` 通过。

**修复管理后台「恢复归档」一律 500（服务暂时不可用）**

- 现象：管理员在「社区归档记录」点“恢复”，前端提示“服务暂时不可用，请稍后重试”；服务端日志 `TypeError: Cannot read properties of undefined (reading 'id')`（栈落在 `getReviewableBoardIds`）。
- 根因：`requireCommunityAdmin(event)` 声明为 `void`（只鉴权、不返回用户），但 `server/api/admin/community/archive/[type]/[id]/restore.post.ts` 写成 `const user = requireCommunityAdmin(event)` 并把 `user` 当 `actor` 传入业务函数，`actor` 恒为 `undefined`，深层读 `undefined.id` 抛错。**所有管理员恢复归档都会失败**，与具体帖子无关。
- 修复：`requireCommunityAdmin` 改为返回当前用户，与 `requireCommunityReviewer` 对齐（兼容其余 21 个不取返回值的调用点）；`getReviewableBoardIds` 对缺失操作者 fail-closed 抛 401，不再以 TypeError 形式变成 500，也绝不当作“管理员无限制”放行。
- 测试：新增 `tests/server/community-admin-actor.test.ts`（7 项：原样返回同一 user、超管直通、非管理员 403、未登录 401、管理员无板块限制、缺操作者 401、restore 路由 actor 契约）。

**验证**

- 全量单测 646/646 通过；`eslint` 0 error；`nuxt build` 通过。

### 11.2 扫码补发安全加固与前端重试收口（2026-11-17）

**扫码 803 补发改为绑定发起方**

- 风险：`[...path].ts` 的补发原先只按 unikey 建缓存，而该路由匿名可达、unikey 就写在二维码内容里。任何拿到 unikey 的客户端都能在 5 分钟内兑换 MUSIC_U，把上游一次性的 803 变成可反复读取的窗口。
- 修复：`login/qr/key` 下发 `vh_qr_owner`（`randomBytes(16)`，HttpOnly / SameSite=Lax / Path=/api/api-enhanced/netease / Max-Age=300，已有则不重复下发）；`login/qr/check` 用 `owner + unikey` 组键读写缓存。owner 不匹配或缺失时不缓存也不回放，退回改造前的一次性行为。
- 跨实例：补发缓存改为「进程内 Map + 配置 `REDIS_URL` 时写 Redis」双写，内存未命中再读 Redis，解决 Vercel / Netlify 多实例下首次 803 与前端重试落在不同实例导致补发失效。Redis 读写在 300ms 内放弃，失败只影响补发，不影响登录。

**入口 IP 池收敛到服务端常量**

- `GUANGDONG_CIDRS` 从 `server/utils/neteaseRealIp.ts` 移到 `server/config/constants.ts` 的 `NETEASE_REAL_IP_CIDRS`（AGENTS 4.1 单一权威定义），工具改为 import 引用。

**补发缓存时间戳改用服务端时间**

- 缓存写入、回放判断与清理截止全部改用 `getServerTimestamp()`（AGENTS 2.3），不再直接写 `Date.now()`。

**弹窗关闭后仍在补查（真实缺陷）**

- 现象：`NeteaseLoginModal` 的 `checkStatus` 失败后无条件 `setTimeout` 重试。若请求在途时用户关闭弹窗，`stopPolling()` 已执行，但迟到的 reject 仍会新建定时器，隐藏组件继续轮询，还可能把状态写到重开后的新 unikey 上。
- 修复：新增 `session` 代次，`stopPolling()` 递增；`checkStatus(retry, currentSession)` 在入口、拿到响应后、安排补查前校验代次与 `props.show`；`initLogin` 的每个 await 后同样校验，避免关闭后仍起轮询或覆盖新一轮加载态。`retryTimer` 去掉 `: any`（AGENTS 2.2，纯 JS）。

**文档与测试**

- README 项目树补 `server/utils/neteaseRealIp.ts`。
- `tests/server/netease-real-ip-route.test.ts` 改为 esbuild 虚拟入口（同时导出路由与工具）加 `~~/` 别名；新增 4 项：下发 owner、已有 owner 不重复下发、异 owner 不回放、无 owner 不缓存；原有补发用例改为携带 owner。
- `tests/server/neteaseRealIp.test.ts` 改为 esbuild 打包后加载（工具已依赖 `~~/` 别名）。
- 新增 `tests/fixtures/qr-redis-stub.ts`：Redis 替身，测试不依赖真实 Redis。

**验证**

- 全量单测 649/649 通过；改动文件 `eslint` 0 error；`nuxt build` 43.9s 通过。
- 镜像 `voicehub:qrfix-20261117a` 已部署（回滚位 `authlyric-20261117a`）：容器 healthy、站点 200。
- 线上 `login/qr/key` 响应同时带上游 `NMTID` 与 `vh_qr_owner`，确认 append 未覆盖上游 `set-cookie`。
- 恢复归档未做真实点按复测：管理员 JWT 已过期，线上只验证了鉴权链（无效凭证返回 401，不再是 500）；actor 契约由 `community-admin-actor.test.ts` 7 项覆盖。

### 11.3 出口 IP 取消回退与补发窗口收紧（2026-11-18）

**取消广东网段池回退**

- 变更：`resolveNeteaseOutboundIp(clientIp)` 只做两件事——`NETEASE_REAL_IP` 显式固定值（仅排障）优先，其次透传访客真实公网 IP；其余情况返回 `undefined`，路由**不写 `params.realIP`**，由上游按服务器真实出口请求。
- 删除：`server/config/constants.ts` 的 `NETEASE_REAL_IP_CIDRS`（10 条广东运营商段），`neteaseRealIp.ts` 的 CIDR 解析、FNV 哈希、拒绝采样、`pickGuangdongIp`、`isGuangdongIp`，以及路由里的 `buildRealIpSeed` / `collectCookieText`。
- 理由：伪造出口会让登录地点与账号校验落在非用户实际地区，反而成为异常特征；且地址池一旦与真实访客 IP 混用，出口归属不可预期。宁可让拿不到访客 IP 的请求走服务器真实出口，也不使用第三方地址。
- `NETEASE_REAL_IP_MODE` 默认值由 `gd` 改为 `on`（仍只认 `off` 为关闭，兼容旧值 `gd`）。

**803 补发窗口 60 秒 → 10 秒**

- 缓存 TTL 仍为 300 秒（按二维码有效期），但「可回放」单独用 `QR_REPLAY_WINDOW_SECONDS = 10` 判定：内存按写入时间戳，Redis 按 `pTTL` 反推写入年龄。
- 依据：前端真实补发窗口是 `1.2s × 2 次补查 + 3s 轮询 ≈ 5.4s`，10 秒留约两倍余量；60 秒是需求的 11 倍冗余，属过度暴露。
- 上游（`2113e322`）不在服务端暂存 803，不存在「一次性消费」，其实际可兑换窗口等于二维码有效期（分钟级）且只需 unikey 单因子；本实现为 `owner + unikey` 双因子 + 10 秒时间闸。

**IPv6 归一化**

- `normalizeIPCandidate` 现在把 IPv6 归一为 RFC 5952 规范形（小写、压缩零组），并把 IPv4-mapped 地址还原为点分 IPv4；`isPrivateOrLoopbackAddress` 改为按归一化后的首组做 `fc00::/7` / `fe80::/10` 位判断。
- 修复：`0:0:0:0:0:0:0:1` 这类非规范回环写法此前漏判，会被当作公网地址注入给上游；`::ffff:7f00:1` 此前被误判为非法而返回 `null`，导致地址丢失并落入 `unknown` 共享限流桶。
- 同一地址的不同写法现在映射到同一个规范形，换写法不再能绕过按 IP 的限流计数。

**测试与文档**

- `tests/server/neteaseRealIp.test.ts` 重写为 5 项：公网 IPv4/IPv6 透传、私网/回环/CGNAT/非法值不注入（含非规范 IPv6 写法）、无回退回归保护、固定值优先级、MODE 开关。
- `tests/server/netease-real-ip-route.test.ts`：回退类用例改为断言 `realIP === undefined`；新增「9 秒内仍可回放」正向用例，原「61 秒不回放」改为「11 秒不回放」；新增非规范 IPv6 归一、IPv6 回环/链路本地/唯一本地不注入、IPv4-mapped 还原三项。
- `deploy/.env.example` 与 README 同步新语义（README 历史章节保留原文并追加调整说明）。



### 11.4 修复 V-01：默认弱 JWT 密钥 → 认证完全绕过（2026-11-18）

来源：`SECURITY_REVIEW.md` V-01（Critical，已实测）。只处理该条，V-02/V-03/V-04 未动。

**启动期校验密钥强度**（`server/utils/jwt-enhanced.ts`）

- `loadJwtSecret()` 拒绝：未配置/空白、长度 < 32、已知示例值（`your-jwt-secret-here`、`your-very-secure-jwt-secret-key` 等）、字符种类 < 12 的低熵串。
- `server/plugins/00.jwt-secret.ts` 在 Nitro 启动时调用一次——路由 chunk 是懒加载的，只靠 `JWTEnhanced` 静态字段会拖到首个认证请求才触发，弱密钥会被静默带进运行态。

**取消自动建会话后门**（`server/utils/auth-session.ts`）

- `ensureAuthSession` 不再为未知 jti 插入 `loginMethod='legacy'` 的会话记录；查不到或 `userId` 不匹配一律返回 `null`，由中间件按 `invalidToken` 拒绝。
- 正常登录/2FA/OAuth/注册/WebAuthn 均走 `createAuthSession` 先落库再签发，不受影响；`change-password` 与 `set-initial-password` 复用 `event.context.authSessionId`，也不需要补建路径。

**配置与示例**

- `deploy/docker-compose.yml`：`JWT_SECRET=${JWT_SECRET:?请在 .env 中设置至少 32 位的高熵随机 JWT_SECRET}`，漏配直接拒绝启动。
- 两份 `.env.example` 不再提供可直接运行的示例值（原 `your-very-secure-jwt-secret-key` 会被新校验拒绝）。

**本地实测（`/root/vh-lab`）**

| 场景 | 旧镜像 `captcha-20261116j` | 新镜像 |
| --- | --- | --- |
| `JWT_SECRET=your-very-secure-jwt-secret-key` 启动 | 正常监听 | 立即退出，退出码 1 |
| 合法密钥签 + 随机 jti 伪造令牌 → `/api/auth/verify` | HTTP 200（返回 SUPER_ADMIN） | HTTP 401 `invalidToken` |
| 真实账号登录 → `/api/auth/verify` | — | HTTP 200 |

升级注意：旧版本已写入 `auth_sessions` 的 `login_method='legacy'` 记录不会自动失效，仍可用到过期（6h）。生产上若从未暴露弱密钥，这些记录不存在；否则升级后建议清理一次：

```sql
DELETE FROM auth_sessions WHERE login_method = 'legacy';
```

### 11.5 安全基线更新：Nginx / PostgreSQL / SafeLine（2026-11）

按主机安全报告的 CVE 清单处置，判定原则与最低版本见 `deploy/security/README.md`。具体执行记录、备份位置不入仓库。

- **Nginx** 1.30.6 → 1.30.7：命中 CVE-2026-123633（HTTP/2 UAF，CVSS 9.2）受影响区间，且启用 `http2 on` + 反代。升级后须 `systemctl restart`，reload 不替换运行中的二进制。
- **PostgreSQL** 15.19 → 15.20：15.20 修 52 个 CVE，含 CVSS 8.1 的 CVE-2026-14661。同主版本小升级，重建容器复用数据目录，无需 `pg_upgrade`；升级前后关键表行数与表数量一致。
- **SafeLine** 9.4.4 → 9.4.5：NGINX2Root 系列 CVE 修复版；tengine 版本号不变，需看 githash 判定。
- **OpenSSL** 3.0 分支相关条目均为 Low，发行版走回移补丁、无 apt 升级路径，不源码编译，按 USN 跟进。
- 内网组件（PostgreSQL）不因「不对公网」免修，仍按补丁升级。

详见 `deploy/security/README.md`。


### 11.6 AI 代码审查意见处置（2026-11-20）

对自动化审查提出的条目逐条核实，只改确有行为影响的部分，其余标注判定依据。

**已修**

- `SongDownloadDialog`：下载重试判定从「中文文案正则 + 错误码」改为**纯错误码**。新增 `DURATION_UNREADABLE`、`MUSIC_URL_MISSING` 码，试听错误统一走 `createPreviewDurationError()`；原正则只保留与语言无关的网络/HTTP 片段。此前英文界面下「时长读取失败」「取链失败」不会被判定为可重试，兜底链直接放弃。
- `AudioPlayer`：换源增加入口 token（`sourceRecoveryAttempt`），后发起的 fallback 使前一轮在 `await` 后退出；此前同一首歌并发触发换源时两轮会同时改写 `currentSrc` 与播放状态。切歌时 token 与 epoch 一并递增。
- `musicUrl.getMusicUrl`：`preferPlatformResolve` 仅在**有 musicId 的授权音源**上生效。无 musicId 的纯自定义链接直接沿用，不再先走一次必然失败的平台解析。
- `NeteaseLoginModal`：`timer` / `retryTimer` 去掉 `any`，改用 `ReturnType<typeof setInterval|setTimeout> | null`。
- `SongDownloadDialog`：预下载读不到时长（0 / 超时）时不再写入缓存——此后下载会直接复用该 blob 并跳过完整性校验，残缺文件会绕过试听判定落盘；改为抛 `DURATION_UNREADABLE` 走兜底链换源。`probeAudioDuration` 自身抛异常也归入同一错误码。
- 两份 `.env.example`：补充「留空 JWT_SECRET 会导致启动失败，需先填写再启动」。
- 新增 `tests/server/jwt-startup-plugin.test.ts`：把启动插件按 Nitro 注册语义执行，断言未配置 / 示例值 / 低熵在模块加载阶段即抛错，不依赖首个认证请求。
- `tests/server/preview-duration.test.ts` 补负值与 `undefined` 边界。
- `.github/workflows/ai-pr-review.yml`：精简材料改为「安全 / 认证 / IP / 试听判定」优先排序，避免核心实现被 diff 预算挤掉后审查只能报「被引用但未送审」；预算与截断上限不变。
- `jwt-enhanced`：新增 `loadJwtSecretOrFail()`，校验失败先打一行 `[security] JWT_SECRET 校验未通过…` 再抛出；静态字段与启动插件共用，实测容器日志首行即原因，不必翻堆栈。
- `README`：三处 `JWT_SECRET=your-…` 示例替换为「粘贴 `openssl rand -base64 48` 输出」——原示例值会被启动校验拒绝，照抄即启动失败。
- 网易云路由：`NETEASE_REAL_IP_DEBUG=true` 时，未取到访客公网 IP 的分支也记录一行，便于区分「透传成功」与「走服务器出口」。
- `ip-utils` / `neteaseRealIp`：IPv6 作用域 ID（`fe80::1%eth0`）在校验与透传前剥离。此前 `isIP` 认可带 zone 的写法但 WHATWG 解析器拒绝，非链路本地的带 zone 地址可能被原样发给上游；同一地址带不带 zone 还会落到不同限流桶。
- `SongDownloadDialog`：`assertCompleteAudio` 的判定由 `duration < 0` 改为 `duration <= 0`。探测超时返回 `0` 此前会直接放行，等于未校验就落盘；现在与预下载路径一致，超时与解码失败都换源。

**核实为不成立（不改）**

- 「`preloadSong` 与 `getAudioBlobForSong` 对同一 blob 两次探测」：两者是**不同请求、不同 blob**；预下载命中缓存时直接复用（含已探测的 duration），不重复探测。
- 「`previewOnly` 文案键无使用处」：`AudioPlayer` 的试听提示直接引用该键，材料截断导致未展示。
- 「`resolveNeteaseOutboundIp` 可能回退到 `x-forwarded-for`」：`getClientIP` 在未配置 `TRUSTED_CLIENT_IP_HEADERS` 时不读任何转发头，只用 TCP 地址；`resolveNeteaseOutboundIp` 只接收该结果，无其它回退分支。
- 「换源闭包捕获 epoch 导致先发调用误判放弃」：`trySwitchPlaybackSource` 从不写 epoch，只读；真实问题是并发轮次无互斥，已按上条修。
- 「`handleLoginSuccess` 的 `userRes.ok` 恒为 true」：`Response.ok` 是 `status` 落在 200–299，非 2xx 时为 false，现有判断有效。
- 「`badDurationFixTask` 可能只是定时器句柄、调用 `.cancel()` 会抛错」：该任务由 `{ cancel }` 对象显式创建，取消时执行 resolve，不是 `setTimeout` 返回值。
- 「`ScheduleList` 常驻挂载会在 `show=false` 时后台初始化二维码」：`watch` 回调首行即 `if (newVal)`，`immediate` 阶段 `show` 为 false 时不执行 `initLogin`，也不会启动轮询。
- 「Docker Compose 不支持 `${VAR:?err}`」：Compose v2 使用 compose-go 插值，实测缺变量时 `docker compose config` 直接报 `required variable JWT_SECRET is missing a value` 并拒绝解析，不会把字面量传进容器。
- 「`checkStatus` 遇到网关 HTML 会二次抛错、补查计时器重复触发」：`!res.ok` 在解析 JSON 之前就抛出，HTML 错误页不会进入 `res.json()`；补查最多两次且受 `session` 与 `props.show` 双重闸门，不存在无限重试。
- 「`checkStatus` 关闭后 `retryTimer` 仍存活」：`stopPolling()` 已 `clearTimeout(retryTimer)` 并置 `null`，关闭路径（`handleClose`）首先调用它。
- 「`touchAuthSession` 对不存在的会话延期会报错」：该函数是 `UPDATE ... WHERE id = ? AND revoked_at IS NULL`，无匹配行时影响 0 行，不抛异常。
- 「`PRIORITY_FILE` 正则漏掉 `.ts` / `preview-duration`」：正则为前缀匹配，`server/utils/neteaseRealIp` 可命中 `neteaseRealIp.ts`；`preview-duration` 项写在 `app/utils/` 前缀上，与实际路径一致。

**保留现状（有明确理由）**

- `Error(msg, { cause })`：仓库内多处既有写法，现代运行时均支持；即使不支持也只丢失 `cause` 引用，外层 `Error` 仍有自身堆栈。
- `AudioPlayer` 的模块级可变状态：播放器本身是全局单例，SSR 预渲染不触达换源路径；改为组件内 ref 会引入多实例状态分裂。
- 送审材料缺失的 `jwt-enhanced.ts` / `00.jwt-secret.ts` / `preview-duration.ts`：实现完整，无测试环境跳过分支，边界值（`NaN`、`<=0`、`null`）均返回「不判定」。

### 11.7 WAF 大 body fail-open 加固 + 备份 GFS 分层（2026-11-29）

**SafeLine 9.4.5 → 9.4.7**，同时修掉一处厂商未处理的检测绕过。执行记录与配置备份不入仓库，方案与参数见 `deploy/safeline/README.md` 第十五章。

- **绕过**：雷池 tengine 把请求体送语义引擎时存在 **1 MiB 硬顶**（实测精确边界 1,048,576 B）。越过之后不是"只检测前 1 MiB"，而是**整条请求跳过检测且 fail-open**——body 尾部的 SQLi、query 里的 SQLi、header 里的注入一并漏放。9.4.6/9.4.7 复现仍在；`t1k_body_size` 调到 64m 无效，`t1k_detect_body_size`/`t1k_buffer_size`/超时参数均不能移动边界。日志里只有一条 `mass_package`（`risk_level=0`、`action=0`）记账，容易被误读为"已防护"。
- **修法**：默认路径 `client_max_body_size 1024k`（超限 413，把 fail-open 变成 fail-closed），只对 4 个确实需要大 body 的端点开 server 级 `location` 白名单：社区图片 32m、后台媒体 3m、备份上传/恢复各 128m。白名单端点内 >1 MiB 仍不做语义检测，由应用层「登录态 + 角色 + 文件类型/大小校验」兜底。
- **持久性**：`sites-enabled/IF_<id>` 是生成物，后台保存或 `mgt-cli gen-tengine-website` 会整体重写；默认那半放在不会被覆盖的 `custom_params/`，白名单那半由 `voicehub-waf-bigbody.timer`（5 分钟）幂等补回，`nginx -t` 不通过则保持旧配置。
- **备份分层**：新增 `deploy/automation/scripts/07-backup-gfs.sh`，把「生成」（01）、「当日上传」（02）、「分层轮转」（07）拆开，01/02 不再删任何数据，避免 TAT 与本地 cron 两套清理逻辑互删。COS 侧用 WORM(COMPLIANCE) 头 + 桶生命周期滚动，脚本内不调用 `coscmd delete`。

### 11.8 歌曲列表切换排序不刷新 + CodeQL 与依赖漏洞清零（2026-12-12）

**歌曲列表**

- `app/components/Songs/SongList.vue`：`buildListQuery()` 引用了未声明的 `sortOrder`，`<script setup>` 执行到该处抛 `ReferenceError`，`emitListQuery` 中断，请求没有发出。补上 `const sortOrder = ref('desc')`（社区 PR #67）。
- 同文件 `watch(sortBy)` 只把 `currentPage` 置 1、不触发查询，切换排序后列表不刷新。改为同时 `emitListQuery({ page: 1 })`。
- 游客不受影响：`emitListQuery` 首行 `if (!serverPaginated.value) return`，未登录用户走 `clientDisplayedSongs` 前端排序。
- 后端 `/api/songs` 的分页与排序实现一直是完整的（`page`/`pageSize`/`sortBy`/`sortOrder`、`COUNT(*) OVER()` 算总数）；`/api/songs/public` 不接受分页参数，固定返回全量。

**邮件纯文本兜底**

- `server/services/smtpService.ts`：纯文本兜底由 `finalHtml.replace(/<[^>]*>/g, '')` 改为单遍扫描的 `htmlToPlainText`。原写法删掉一段后两侧字符可能重新拼成标签（`<scr<script>ipt>` 删掉内层后仍是 `<script>`）。新实现按 `indexOf('<')` 逐段推进，注释与 `script`/`style` 内容整体跳过，块级标签转换行，末尾解码 `&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&nbsp;` 与数字实体。
- `tests/frontend/storage-page-ui.test.ts`：模板去注释由 `replace(/<!--[\s\S]*?-->/g, '')` 改为单遍扫描的 `stripTemplateComments`，避免删除后拼出新的注释起始序列造成断言误判。

**机器人改密**

- `server/api/bot/voicehub/password-reset.post.ts`：待确认口令由 `createHash('sha256')` 改为 `bcrypt.hash(password, 12)`，校验由摘要等值比对改为 `bcrypt.compare`。`pendingToken` 经 `seal()`（AES-256-GCM，TTL 300 秒）加密后返回机器人侧，可能被日志留存，SHA-256 可被字典快速还原。机器人令牌本身仍用 SHA-256 指纹做等值比对。
- 账号口令存库口径不变，仍是 `userService.updateUserPassword` 的 `bcrypt.hash(newPassword, 12)`。

**依赖漏洞**

`package.json` 的 `pnpm.overrides` 新增三条，锁文件只新增 `minimatch@11.0.12` 一个包。

- `glob@>=11.0.0 <12.0.0` → `14.0.7`：`workbox-build@7.4.0` 引入。`workbox-build` 只调用 `globSync` 的 `cwd`/`follow`/`ignore` 三个选项，glob 14 导出同名且三项语义一致，`getManifest` 实测正常。
- `minimatch@>=7.0.0 <11.0.1` 与 `minimatch@>=11.0.6 <11.0.10` → `11.0.12`：`webdav`、`readdir-glob`、`eslint-plugin-import-x`、`glob@11.1.0` 引入。升级前后 8 组 pattern 匹配结果逐一一致。
- `esbuild@~0.18.20` → `0.25.12`：`@esbuild-kit/core-utils@3.3.2` 引入（drizzle-kit 链路）。`drizzle-kit generate` 实测通过。

### 11.9 年度报告：个人 15 屏 + 系统报告 + 分享链路（2026-12-26）

**个人年度报告**

- `server/api/user/year-review.get.ts` 由 8 个指标扩到完整报告：总量、年度第一首歌、年度歌手 Top 10、年度歌曲 Top 10、12 个月投稿与当月歌手、四季占比、平台占比、等待最久、最晚投稿时刻、点歌天数与最长连续、年度关键词、灵魂底色。新增 `year` 参数，缺省取北京当前年，越界与格式错误返回 `YEAR_REVIEW_YEAR_OUT_OF_RANGE`。
- `server/utils/year-review/pure.ts` 收敛纯计算：年份参数校验、北京时间年份边界、统计截止日期、中位数、百分位、时段与季节划分、最长连续天数、投稿到播出天数、分享 token 校验。`common.ts` 负责年份范围（首条投稿年份为下限）、曲风缓存读取、全站点歌天数分布；`personal.ts` 做聚合并按 `userId:year` 缓存 5 分钟。
- 口径按数据可得性定：库里没有播放记录与收听时长，第 8 屏为「最晚投稿时刻」、第 2 屏不含收听时长；`songs` 表无 `album` 列，第 6 屏为「最爱歌曲」；`playedAt` 只在标记已播放时写入，等待时长只统计 `played=true` 的投稿。
- 百分位取「点歌天数超过全站百分之多少的用户」，分布为全站聚合，按年缓存 10 分钟，样本少于 5 人时返回 null 不给结论。

**系统年度报告**

- `server/api/admin/year-review.get.ts` 聚合全站业务指标：投稿与播出、12 个月趋势、峰值日、用户规模与年级分布、投票、排期与开播、学期、重播、联合投稿、点歌券、社区、公告与改名、音源插件、存储、通知、在线峰值、上年同比。不含攻击日志、登录失败、审计与 API 调用量。
- 权限走新增私有码 `priv:year-review`：登记进 `PRIVATE_PERMISSION_CODES`（只有持 `*` 的超管模板生效，`priv:*` 域通配覆盖不到）、`ADMIN_ROUTE_RULES`、`SUPER_ADMIN_ONLY_PATTERNS`、`ADMIN_PAGE_CAPABILITIES`、`SUPER_ADMIN_ONLY_PAGES`，ADMIN 一律 403。
- 聚合按年缓存 10 分钟；同比在上年无任何数据时整块隐藏。

**分享链路**

- 新增 `YearReviewShare` 表：token 只存 sha256，`payload` 存脱敏快照，30 天过期，可撤销。生成时返回一次明文 token，列表页不回链接。
- `POST/GET /api/year-review/share`、`DELETE /api/year-review/share/:id`、`GET /api/year-review/share/:token`、`GET /api/year-review/share/:token/card.png`。匿名只放行 64 位十六进制 token 的 GET/HEAD，公开端点限流 60 次/分、卡片 30 次/分。
- `server/utils/year-review/card.ts` 用 SVG 模板加 sharp 出 1080×1920 与 1080×1440 两档 PNG，封面按 `IMAGE_PROXY_ALLOWED_HOSTS` 校验后拉取并只按魔数放行栅格图，卡片图单独设 `Cache-Control: public, max-age=600`（覆盖 `/api/**` 的 no-store）。
- 公开页 `app/pages/s/year-review/[token].vue` 输出 `og:title` / `og:description` / 绝对地址 `og:image` 与 `noindex`，微信内（`detectEmbeddedBrowser().isWeChat`）出右上角引导遮罩。`app/middleware/auth.global.ts` 放行 `/s/` 前缀且不参与强制改密门控。

**前端**

- `app/pages/year-review.vue` 重写为 15 屏翻页容器，只挂载当前屏与相邻屏（15 屏全量渲染会拖死浏览器）；年份切换、滚轮/键盘/触摸翻页、空态与错误态重试。
- 新增 `app/components/year-review/`：`YrPage`（背景层/内容层/浮层插槽）、`YrCover`、`YrAvatar`（封面尺寸收敛与「直连 → 站内代理 → 占位图」三级降级）、`YrShareDialog`、`YearReviewPrompt`（首页入口横幅与提示弹窗）与 15 个 `YrScreen*`；删除旧 6 个 slide 与无引用的 `ShareCard.vue`。
- `app/assets/css/year-review.css` 按网易云年度报告版式重写，封面用真实专辑图，列表铺满并出血到屏幕边缘。
- 入口：首页用户下拉与账号页各加「年度报告」；后台侧边栏新增「数据报告」分组与 `year-review` 菜单项。
- 首页入口横幅与提示弹窗移植自上游 `YearReviewPrompt.vue` 并做了 Plus 适配：`aside` 横幅常驻（仅 12 月 15 日至次年 1 月 15 日显示），`Teleport` 弹窗在北京时间 12 月弹当年、1 月补弹上一年；按「用户 + 年份」写 sessionStorage（本次页面）与 localStorage（今年不再提示），弹窗打开时锁页面滚动、焦点移入、Escape 关闭、Tab 循环在弹窗内；被其他 `aria-modal` 弹窗、重要通知或法务确认挡住时自动让位。桌面端宽度由父容器 `.main-content` 的 `max-width: 1440px` 约束，弹窗 `width: min(440px, 100%)`、年份 `clamp(64px, 20vw, 96px)` 已在组件内处理；`/year-review` 支持 `?year=` 深链。
- 移除 `app/pages/index.vue` 里 228 行无模板对应的年度报告弹窗样式。

**数据库与规范同步**

- 新增两张表：`YearReviewShare`（分享链接）与 `SongTypeCache`（曲风解析结果缓存，`resolveSongTypes` 原先现查现用不落库）；`Vote` 增加 `vote_created_at_idx` 支撑按年聚合。迁移由 `pnpm db:generate:name` 生成。
- 新增错误码 8 个，三处同步（`SERVER_ERROR_CODES` + zh/en `serverErrors`）；`app/utils/timeUtils.ts` 补 `getBeijingMinute`；双语词典 `pages.yearReview` 两文件结构一致。
- 服务端只返回事实（数值、键、原始曲风名），文案全在前端词典，双语可对齐。
- 新增 `tests/server/year-review.test.ts` 13 项；服务端类型检查通过。

### 11.10 年度报告分享卡片服务端渲染缺 CJK 字体（2026-12-31）

- 现象：分享卡片 `/api/year-review/share/:token/card.png` 输出的 PNG 里中文与数字全部变成方块。原因是运行阶段镜像（node:24-alpine）没有安装任何字体，`sharp` 用 SVG 模板渲染 `<text>` 时 `FONT_STACK` 里的 Noto / WenQuanYi / Droid 全部匹配不到，只能落到无字形回退。
- 修法：`Dockerfile` 运行阶段安装 `fontconfig` 与 `font-noto-cjk`（Alpine 走 `apk add`，Debian 系运行时镜像走 `apt-get install fonts-noto-cjk`）；`server/utils/year-review/card.ts` 的 `FONT_STACK` 增加 `'WenQuanYi Zen Hei'`，与 Alpine `font-wqy-zenhei` 包实际族名一致。
- 验证：在生产镜像内临时安装字体后同一段 SVG 渲染出「2026 年度点歌报告 / 144 次点歌」等中文与数字，`fc-match "Noto Sans CJK SC"` 命中 NotoSansCJK。


### 11.11 同步上游 v1.6.0.9（2027-01-02）

- 手动移植上游 1.6.0.9 除「年度音乐手册页面与分享卡样式重构」外的全部改动：编码路径鉴权绕过修复 GHSA-2579-c5vf-39ff（统一 `getRequestPathname` 读取已解码路径、开放 API 未登记权限默认拒绝、高危处理器 `requireAdminRouteAccess` 复核）、播放意图与播放地址过期自动刷新、PlayerCover 统一封面组件、权限矩阵权限说明与持有者名单、音乐播放地址刷新、投稿计划优先级与准入模式（新增迁移 `20270101120000_request_time_priority_accept_mode`）、补全歌曲时长、站点图片上传与手动 URL 配置、网易云 API 依赖替换为 `@mf-creations/neteasecloudmusicapi`。
- 年度报告相关（`YearReviewPrompt`、`YearReviewStory`、分享卡重构、封面重试）沿用社区版自研 15 屏实现，不合入上游同功能文件。
- `package.json` 版本 2027.1.2.0，`css-what` override 8.1.0 并入，`minimatch` 升到 11.0.10。
- 迁移总数 100 → 101（idx 100 为投稿计划优先级/准入模式；snapshot 链按社区版顺序重建）。

### 11.12 同步上游 main 12-24～12-31 提交（2027-01-02）

- 手动三方合并上游 main 相对 1.6.0.9 的 17 个提交（ecab573 至 a55988c 之后全部）：分享链接投稿（5977754）、评论语音与主创说（cd92a23）、逐字歌词（f4402b8）、咪咕取链重写（fcb8d21）、登录已登录状态与会话替换（a718ab6）、Cookie 写请求 CSRF 与强制改密策略修复（f743156）、音乐状态安全校验（ff77134）、备份恢复权限强校验（7b71ff3）、网易云 Cookie 过滤与真实 IP（458f0c4）、图片/媒体安全 MIME 与 CSP（965ef79）、依赖更新（dcec31b/ca0fb16/18873e6）。
- 冲突处理：`music/state.post.ts` 沿用社区版「元数据以数据库为准」的切歌广播并叠加同源校验/限流；`netease [...path].ts` 取上游 Cookie 过滤 + 社区版全端点真实 IP 策略；`proxy/image.get.ts` 取上游安全 MIME/CSP + 社区版域名/端口白名单与每 IP 限流；`auth.ts` 取上游 CSRF/强制改密修复 + 社区版 pending_deletion/merged 状态；`migu/playurl.get.ts` 取上游新取链逻辑 + 社区版咪咕域名白名单探测；`export/upload/cleanup` 三个后台处理器取上游 `requireAdminRouteAccess` 与文件名白名单。
- 社区版登录/2FA/通行密钥保留原有风控、登录提醒与登录尝试记录，同时接入上游 `revokeReplacedAuthSession`。
- 删除上游已废弃的 `server/utils/auth.ts`、`server/utils/astrbot-share-link.ts`；测试夹具补齐社区版模块（accountNotifications、loginAttempt、rolePages 等）。
- 版本 2027.1.2.1，迁移无变化（101），`pnpm test` 1506 项全过，服务端类型检查通过，`drizzle-kit check` 通过。

### 11.13 运维看板统一为 VoiceHub 主题样式（2027-01-02）

- 运维看板不再写死雷池深色配色：`OpsBoard/Shell.vue` 将 `--ob-*` 变量映射到站点主题令牌（`--bg-primary`、`--bg-secondary`、`--text-primary`、`--border-secondary`、`--primary` 等），卡片圆角、阴影、按钮与分段标签样式同后台其它页面，并自动跟随 ClassicDark / ClassicLight / ModernLight 主题。
- 指标卡、Top 列表、在线人数、图表、服务器指标、流量配额、雷池状态、封禁名单与日志清理中的硬编码颜色全部改为主题变量；图表系列色改用 CSS 变量；页面不再用 `bodyAttrs` 覆盖整页背景。
- 标题区改为 VoiceHub 图标风格（lucide `Gauge` / `RefreshCw`），顶栏定时刷新与时间范围切换保持原功能。
- 新增 `tests/frontend/opsBoard-ui.test.ts` 4 项静态守卫：不残留旧深色配色、Shell 变量映射、页面无 `bodyAttrs`、图表色使用主题变量。

### 11.14 自助注销改为邮件撤销链接（2027-01-02）

- 宽限期保留（30 天），但宽限期内账号不能登录：`pending_deletion` 在登录接口、鉴权中间件与 OAuth 回调都返回「宽限期内不能登录」并提示使用确认邮件中的撤销链接。
- 注销确认邮件改用 `actionUrl` 按钮（「撤销注销申请」）附带限时撤销链接（30 天，`accountDeletionToken` 绑定 `userId` 与 `deletionRequestedAt`，重新申请后旧链接失效）；确认注销后撤销该账号全部登录会话。邮件发送失败则回滚注销申请，避免账号被锁且没有撤销入口。
- 新增公开接口 `POST /api/auth/cancel-account-deletion`（公开 API 白名单）与页面 `/cancel-account-deletion`：凭令牌把账号恢复为 `active` 并吊销全部登录会话；删除原登录态撤销接口 `cancel.post.ts`，`cancelAccountDeletion` 抽到 `server/utils/accountDeletion.ts`。
- 注销状态查询接口只返回 `hasEmail`；账号页去掉宽限期内的撤销区块，确认注销后自动登出并提示查看邮件；后台审核页文案同步。确认邮箱不可用时返回 `DELETE_ACCOUNT_EMAIL_FAILED`。
- 新增 `tests/server/account-deletion-token.test.ts` 5 项：令牌签发/校验、篡改拒绝、过期失效、与登录令牌密钥隔离、公开路由仅 POST。
