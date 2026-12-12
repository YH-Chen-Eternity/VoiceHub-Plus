# 常见问题

## 遥测默认关闭，如何开启

遥测默认关闭。关闭时服务端不初始化错误上报 SDK，也不发送实例心跳；前端同样不上报。

开启路径：管理后台 → 站点配置 → 「安全与隐私设置」→ 勾选「启用错误追踪与遥测」并保存。除后台开关外，还需在环境中配置 Sentry DSN 且 `SENTRY_ENABLED` 未被设置为关闭，生产环境才会上报（见 `.env.example` 的 Sentry 段）。

可核对位置：

- `server/utils/telemetry.ts`：`isTelemetryEnabled()` 读取系统设置，读取失败按关闭处理，结果缓存 5 分钟；
- `server/plugins/00.sentry.ts`：`ensureSentryInitialized()` 在开关关闭时直接返回，不调用 `Sentry.init`；`beforeSend`、`beforeSendLog`、`beforeSendTransaction` 均再次校验开关；
- `app/plugins/sentry.client.ts`：先请求 `/api/system/instance`，`telemetryEnabled` 为假时直接返回；
- `app/components/Admin/SiteConfigManager.vue`：「安全与隐私设置」区块的 `telemetry-enabled` 复选框。

## 品牌素材缺失，页面 Logo 与校徽不显示

`public/images/` 下的 `logo.png`、`school-logo-light.png`、`校徽.png`、`校徽.webp` 被 `.gitignore` 排除，不随仓库分发。构建前未放入这些文件时，镜像内 `.output/public/images/` 缺少对应文件，`/images/*` 返回 404。

处理：

```bash
ls public/images/logo.png public/images/school-logo-light.png public/images/校徽.png public/images/校徽.webp
docker exec voicehub ls .output/public/images
```

四个文件在构建前补齐后重新构建镜像。`.dockerignore` 未排除 `public/`，放入即进入构建上下文。详见[首次部署](deployment-first-time.md)。

镜像已在别处构建好、只能在运行中的容器里补文件时，光 `docker cp` 进去不够：Nitro 在构建期把 public 资产清单固化进 `.output/server/chunks/nitro/nitro.mjs`，运行时按 `assets[id]` 精确查表，没有通配回退，清单里没有的路径仍返回 404。要么把文件补进清单，要么按上面的方式重新构建镜像。

## 后台接口返回 403

403 由集中守卫表判定，常见原因有两类：

1. 端点未登记。`/api/admin/**` 的准入只由 `server/utils/admin-permission-routes.ts` 的 `ADMIN_ROUTE_RULES` 决定，未登记的路径与方法默认拒绝并记录日志。新增端点须登记实际路径与 HTTP 方法。
2. 权限码缺失。规则中的业务码必须在 `app/utils/admin-permissions.ts` 的 `ADMIN_PERMISSION_CODES` 内，且当前账号通过角色模板或显式授权持有该码。目录外的码（含通配形态）会在归一化时被丢弃。

定位步骤：

- 查看服务端日志中的拒绝记录，确认被判定的路径与所需权限码；
- 在 `admin-permission-routes.ts` 中搜索该路径，确认规则存在且方法匹配；
- 在后台「角色权限」页确认账号实际持有的权限，注意 `!权限码` 显式拒绝优先于授予；
- 运行 `tests/server/admin-permission-routes.test.ts`，确认守卫表与 `server/api/admin` 端点一一对应。

不要通过扩大通配规则解决 403。

## 生成迁移时报 collision

合并迁移目录后可能出现两个快照共用同一 `prevId`，`pnpm db:generate` 报 collision 并终止。迁移文件（SQL、`meta/*_snapshot.json`、`meta/_journal.json`）必须由 drizzle-kit 生成，不得手写。

处理：

1. 检查 `app/drizzle/migrations/meta/_journal.json` 条目顺序与各快照的 `prevId`；
2. 以可生成的状态重建基线快照，再用 `pnpm db:generate:name <name>` 重新生成；
3. 执行 `pnpm db:check` 确认快照链连续。

详见[上游迁移](upstream-migration.md)。

## pnpm 提示 pnpm.overrides 不再被读取

依赖覆盖当前只维护在 `package.json` 的 `pnpm.overrides`（`package.json:134`），生效结果记录在 `pnpm-lock.yaml:7` 的 `overrides` 段。部分 pnpm 版本不再从 `package.json` 读取该字段并打印提示，此时覆盖不会生效。

处理：

1. 确认 pnpm 版本与 `package.json` 的 `packageManager`（`pnpm@10.29.3`）一致，用 `corepack enable` 或 `corepack prepare pnpm@10.29.3 --activate` 固定；
2. 若版本已固定仍提示，将 `pnpm.overrides` 迁移到 `pnpm-workspace.yaml` 后重新执行 `pnpm install` 生成锁文件；
3. 不要手改 `pnpm-lock.yaml`，`pnpm install --frozen-lockfile` 会校验一致性。

## Redis 未就绪时的降级行为

未配置 `REDIS_URL` 或 Redis 连接失败时，不同能力的行为不同：

- 限流：回退当前进程内存，日志 `[RateLimit] Redis 限流失败，已回退到内存限流`（`server/utils/rateLimiter.ts`）。单实例可用，多实例会各算各的额度。
- 邮箱验证码：优先 Redis，失败回退进程内存并记录 `[EmailCode] Redis 写入失败，已回退内存存储`（`server/utils/email-verification.ts`）。进程重启会丢失未验证的验证码。
- 验证码与登录挑战等短期状态：配置 Redis 后故障不会静默切换到内存副本，而是直接返回「分布式短期状态服务暂不可用」（`server/utils/captchaStore.ts`），避免两份状态不一致。
- 流量统计：Redis 不可用时静默跳过，不影响媒体响应（`server/utils/trafficMeter.ts`）。

排查顺序：确认 `REDIS_URL` 格式与密码、容器网络可达、`docker logs voicehub | grep -i redis` 无连接错误，再确认 `REDIS_KEY_PREFIX` 未与其他实例冲突。

## 媒体文件丢失

媒体文件（社区图片、公告配图）的字节存放在 `MEDIA_STORAGE_DIR` 指向的目录（默认 `./data/media`），数据库 `MediaAsset` 表只保存相对路径，读取统一经过 `/api/media/[id]` 的可见性校验。

排查：

1. `docker exec voicehub ls -l /app/data/media`：确认挂载目录存在且有分片子目录；
2. 确认编排中的卷挂载与 `MEDIA_STORAGE_DIR` 指向同一路径（见[首次部署](deployment-first-time.md)），容器重建后未挂载卷会得到空目录；
3. `docker logs voicehub | grep '\[media-storage\]'`：读取失败会打印相对路径；
4. 文件存在但读取报 `EACCES` / `permission denied` 时检查属主：`docker exec voicehub id` 确认运行 uid 为 `1000`，`ls -ld <媒体目录>` 确认宿主目录属主；属主不是 `1000` 时执行 `sudo chown -R 1000:1000 <媒体目录>`。更换镜像后运行用户变化会触发该问题，只 `chmod` 不改属主不解决新建上传失败；
5. 确认数据库记录仍在：`SELECT id, "storagePath", "previewPath" FROM "MediaAsset" ORDER BY id DESC LIMIT 10;`；
6. 若记录存在而文件缺失，从媒体目录备份恢复；若文件存在而接口 404，检查该媒体是否被清理队列回收（`GET /api/admin/storage/cleanup`）或可见性校验未通过。

存储清理队列的实现见 `server/utils/storage/file-cleanup.ts`，队列状态与手动触发方式见[维护指南](maintenance.md)。
