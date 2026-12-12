# 项目结构

本文件描述 VoiceHub-Plus 的顶层目录与关键子目录职责。目录树不含 `node_modules/`、`.git/`、`.output/`、`.nuxt/` 等依赖与构建产物。

## 顶层目录树

```text
voicehub/
├── .github/                # GitHub 工作流、Issue 模板与审查配置
├── app/                    # Nuxt 4 应用目录（前端页面、组件与前后端共用代码）
├── server/                 # Nitro 服务端代码
├── public/                 # 直接对外暴露的静态文件
├── scripts/                # 构建、部署与数据库维护脚本
├── tests/                  # 自动化测试
├── deploy/                 # 生产编排参考（docker compose 与环境变量示例）
├── docker-compose/         # 预构建镜像的编排变体
├── moderation-service/     # 社区内容审核服务（可选部署）
├── fnos/                   # 飞牛 OS 安装包配置
├── sh/                     # Linux 一键部署脚本
├── types/                  # 全局 TypeScript 类型声明
├── docs/                   # 部署、迁移与维护文档（本目录）
├── Dockerfile              # 生产镜像构建文件
├── Dockerfile-postgres     # 带 PostgreSQL 的镜像构建文件
├── docker-compose.yml      # 默认编排文件
├── drizzle.config.ts       # Drizzle Kit 配置，迁移输出到 app/drizzle/migrations
├── nuxt.config.ts          # Nuxt 4 主配置
├── package.json            # 依赖与脚本入口
├── pnpm-lock.yaml          # 依赖锁定文件
├── pnpm-workspace.yaml     # pnpm 构建许可配置
├── tsconfig.json           # TypeScript 配置
├── eslint.config.mjs       # ESLint 配置
├── .env.example            # 环境变量示例
├── .dockerignore           # 构建上下文忽略清单
├── .gitattributes          # 行尾统一为 LF
├── .prettierrc             # Prettier 配置
├── .prettierignore         # Prettier 忽略清单
├── .vercelignore           # Vercel 部署忽略清单
├── netlify.toml            # Netlify 部署配置
├── vercel.json             # Vercel 部署配置
├── edgeone.json            # EdgeOne Pages 部署配置
├── flake.nix               # Nix 构建与模块配置
├── flake.lock              # Nix 输入锁定文件
├── UPGRADE.md              # 升级说明
├── CODE_OF_CONDUCT.md      # 行为准则
├── CODE_OF_CONDUCT.zh-CN.md # 行为准则（中文）
├── AGENTS.md               # 协作方行为规范：语言、组件、后端、国际化等约定
├── CUSTOM_CHANGES.md       # 相对上游基线的定制改动说明
├── 社区增强批次-20261027.md # 2026-10-27 社区增强批次明细
├── LICENSE                 # GPL-3.0 许可证
└── README.md               # 项目说明与功能清单
```

## 关键目录职责

### app/

Nuxt 4 应用代码，`~/` 别名指向该目录。

- `app/drizzle/`：Drizzle ORM 的 `schema.ts`、数据库连接 `db.ts` 与 `migrations/` 迁移目录。服务端导入必须写作 `~/drizzle/db`、`~/drizzle/schema`。
- `app/components/`：Vue 组件，按 `Admin/`、`Auth/`、`Community/`、`Songs/`、`UI/`、`Player/`、`AMLL/` 等业务模块分组。
- `app/composables/`：播放器、音源、主题、时间同步等组合式函数。
- `app/utils/`：前后端共用工具，权限码目录 `admin-permissions.ts`、时间换算 `timeUtils.ts`、歌名归一化 `song-name-normalize.ts` 等。
- `app/workers/`：浏览器端 Worker，含音频编码与社区图片本地压缩。
- `app/pages/`、`app/layouts/`、`app/middleware/`、`app/plugins/`：路由页面、布局、路由中间件与 Nuxt 插件。

### server/

Nitro 服务端代码，项目根目录用 `~~/` 别名导入。

- `server/api/`：HTTP 端点目录，按业务域分层；`server/api/admin/` 下的后台端点全部纳入守卫表 `server/utils/admin-permission-routes.ts`。
- `server/services/`：业务服务，例如 `songPlayedService.ts`、`smtpService.ts`、`autoBackupService.ts`、`cardCodeAssignmentService.ts`。
- `server/utils/`：服务端工具与权威实现，例如权限判定 `permission-policy.ts`、遥测开关 `telemetry.ts`、审计写入 `admin-audit.ts`。系统设置新增字段时同步 `system-settings-defaults.ts`。
- `server/utils/storage/`：通用文件存储层，覆盖 S3 兼容配置、预签名上传、文件校验、清理队列（`file-cleanup.ts`）与自检。
- `server/utils/music-source-plugins/`：音源插件运行时，含清单、解析器、沙箱执行（`guest.js`）与票据加解密（`tickets.ts`）。
- `server/config/`、`server/card-codes/`：错误码常量与点歌券相关实现。
- `server/plugins/`、`server/middleware/`：Nitro 插件（遥测、Redis 生命周期、日志保留等）与全局中间件（认证、方法限制、后台守卫）。

### public/

直接对外暴露的静态文件。`public/images/` 存放站点图片；`logo.png`、`school-logo-light.png`、`校徽.png`、`校徽.webp` 被 `.gitignore` 排除，部署时在构建前放入，详见[首次部署](deployment-first-time.md)。`public/audio-match/` 存放听歌识曲前端资源。

### deploy/

生产编排参考目录，全部文件不进入应用镜像：

- `deploy/docker-compose.yml`：应用、PostgreSQL 15、Redis 7 与边缘安全层的编排示例，应用镜像由 `VOICEHUB_IMAGE` 指定。
- `deploy/.env.example`：编排所需变量的示例文件。
- `deploy/nginx/`：宿主 nginx 配置，含站点反代、媒体缓存、限速区与真实 IP 透传。
- `deploy/rewriter/`：边缘安全层 `app-rewriter.js` 与地域白名单 `geo-allow-cidrs.txt`。
- `deploy/automation/`：定时运维脚本（备份、巡检、攻击监控、慢查询、放行 IP 库更新、看门狗、备份演练）、告警投递与 systemd 单元。
- `deploy/safeline/`：雷池 WAF 部署说明与大 body 白名单的自愈脚本。
- `deploy/security/README.md`：部署侧安全基线说明。

编排中引用的 `rewriter/state/`、`postgres_data/`、`redis_data/` 等目录属于部署方私有数据，不在仓库内。

### docs/

本目录，收录文档索引与五篇正文文档：项目结构、首次部署、上游迁移、维护指南、常见问题。新增或删除顶层目录时同步更新本文件与 README 的「项目结构」小节。

### 其他目录

- `scripts/`：`build.js` 负责构建，`build-music-source-plugins.ts` 先构建音源插件运行时，`deploy.js` 负责容器启动时的迁移与管理员初始化，`db-sync.js`、`safe-migrate.js`、`create-admin.js`、`clear-database.js`、`reset-database.js` 提供数据库维护入口，`typecheck-server.js` 是服务端类型闸门。
- `tests/`：`frontend/`、`server/` 两个目录加根级用例，通过 `pnpm test` 运行；`fixtures/` 存放守卫表与端点角色的对照数据。
- `docker-compose/`：面向预构建镜像的编排变体，与 `deploy/` 的差异在于镜像来源。
- `moderation-service/`：独立的社区内容审核服务；审核接口不可用时内容转人工审核，见 `server/utils/communityModerationService.ts`。
- `types/`：`rolePages.ts`、`index.ts` 等全局类型声明。
- `.github/`：`workflows/` 下的 CI 与发布工作流、`dependabot.yml`、`ISSUE_TEMPLATE/` 与 `AI-PR-REVIEW.md`。
