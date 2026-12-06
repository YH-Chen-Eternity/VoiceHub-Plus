# 首次部署

本文描述从源码构建生产镜像、在服务器上完成数据库迁移并启动 VoiceHub-Plus 的完整流程。命令以 `podman` 为例，`docker` 的对应命令参数相同。

## 1. 前置条件

| 项目 | 版本 | 说明 |
| --- | --- | --- |
| Node.js | 24 | `Dockerfile` 的构建与运行阶段均以 `node:24-alpine` 为基线；`package.json` 的 `engines.node` 要求 `>=22.11.0` |
| pnpm | 10.29.3 | 由 `package.json` 的 `packageManager` 字段固定 |
| PostgreSQL | 15 | 编排示例使用 `postgres:15-alpine` |
| Redis | 7 | 编排示例使用 `redis:7-alpine`，用于限流、验证码等短期状态；未配置时相关能力按进程内存降级 |

构建机内存建议不低于 8GB。构建脚本 `scripts/build.js` 默认设置 `--max-old-space-size=6144`，可通过 `BUILD_MEMORY_MB` 与环境变量 `NODE_OPTIONS` 调整。服务器内存不足时在本机构建镜像后传输，不要在服务器上执行 `pnpm run build`。

## 2. 准备配置

```bash
cp .env.example .env
```

`scripts/deploy.js` 的环境检查要求以下变量非空，缺失时报错退出；未设置 `DATABASE_URL` 时迁移会被跳过：

- `DATABASE_URL`：PostgreSQL 连接串。
- `JWT_SECRET`：至少 32 位的高熵随机值，可用 `openssl rand -base64 48` 生成。

首次初始化还需要设置 `ADMIN_INITIAL_PASSWORD`（见 `.env.example`）。注意：当前 `scripts/create-admin.js` 并不读取该变量，它以内置初始口令创建 `admin` 账号并置 `forcePasswordChange: true`，因此无论该变量是否配置，首次登录都必须修改密码。

可选段落按需填写，留空即关闭对应功能：

- 存储：`server/api/admin/storage/` 的 S3 兼容配置在后台维护，歌曲音频与封面走对象存储；社区图片等媒体文件写入 `MEDIA_STORAGE_DIR`（默认 `./data/media`），生产环境必须挂载持久化卷。
- 媒体目录属主：镜像以 uid 1000（用户 `node`）运行，宿主持久化目录必须属主 `1000:1000` 且可写。首次部署与更换镜像后执行：
  ```bash
  sudo chown -R 1000:1000 /srv/voicehub/media
  ```
  校验容器内可写：
  ```bash
  docker exec voicehub sh -c 'touch /app/data/media/.permcheck && rm -f /app/data/media/.permcheck'
  ```
  失败即权限不对。属主不符时图片接口返回 404，日志出现 `[media-storage]` 与 `EACCES`，详见[常见问题](faq.md)。
- SMTP：邮件服务参数在后台「站点配置」维护，敏感字段由 `system-settings:secrets` 权限控制。
- AstrBot：机器人通知地址与密钥在后台「系统配置」维护，未配置时对应通知自动跳过。
- Redis：`REDIS_URL` 与 `REDIS_KEY_PREFIX`，多实例部署时必填。
- 第三方音源：`MUSIC_HYW_*`、`MUSIC_YUAFENG_*`，未配置时该音源自动禁用。

真实的 `.env` 只保存在部署机，不得提交。

## 3. 注入品牌素材

`public/images/` 下的 `logo.png`、`school-logo-light.png`、`校徽.png`、`校徽.webp` 被 `.gitignore` 排除，不随仓库分发。构建前必须自行放入 `public/images/`：

```bash
ls public/images/logo.png public/images/school-logo-light.png public/images/校徽.png public/images/校徽.webp
```

缺少这些文件时构建仍然成功，但镜像内的 `/images/*` 返回 404，页面 Logo 与校徽显示为占位。`.dockerignore` 未排除 `public/`，放入后即进入构建上下文。

## 4. 构建镜像

```bash
podman build -t voicehub:$(date +%Y%m%d) .
# 或
docker build -t voicehub:$(date +%Y%m%d) .
```

构建阶段依次执行：

1. `pnpm install --frozen-lockfile`（失败时回退非冻结安装，再依次回退镜像源）；
2. `pnpm run build`：先构建音源插件运行时，再执行 `nuxt build`；
3. `node scripts/typecheck-server.js`：按白名单检查服务端类型，新增未声明的字段或方法会让构建失败。

运行阶段复制 `.output`、`app/drizzle`、`scripts/`，以非 root 用户 `node` 启动，`PREBUILT=true`。

### 4.1 构建参数与基础镜像

中国大陆网络下容器内无法访问 `registry.npmjs.org`，安装依赖会失败。`Dockerfile` 的 builder 与 runtime 两个阶段都接受 `NPM_REGISTRY` 参数，用镜像源构建：

```bash
podman build --build-arg NPM_REGISTRY=https://registry.npmmirror.com -t voicehub:<tag> .
```

不传该参数时保持默认 npm 源。

基础镜像 `node:24-alpine` 拉取失败时，先在可访问 Docker Hub 的机器导出再导入目标机：

```bash
# 可访问 Docker Hub 的机器
docker save node:24-alpine | gzip > node24.tar.gz
# 目标机
podman load -i node24.tar.gz
```

导入后再执行上述构建命令。

## 5. 传输镜像

在构建机导出并通过 `scp` 传到服务器，再导入：

```bash
podman save -o voicehub.tar voicehub:$(date +%Y%m%d)
scp voicehub.tar user@server:/srv/voicehub/
ssh user@server 'podman load -i /srv/voicehub/voicehub.tar'
```

目标机内存为 3GB 时不建议本地构建，`pnpm run build` 会因内存不足失败。传输完成后删除镜像归档，避免占满磁盘。

## 6. 运行编排

`deploy/docker-compose.yml` 提供完整参考。应用服务的最小片段：

```yaml
services:
  voicehub:
    image: ${VOICEHUB_IMAGE}
    container_name: voicehub
    restart: unless-stopped
    env_file: .env
    environment:
      - TZ=UTC
      - NODE_ENV=production
      - PREBUILT=true
      - MEDIA_STORAGE_DIR=/app/data/media
    volumes:
      - ./media:/app/data/media
    ports:
      - "127.0.0.1:3000:3000"
    stop_grace_period: 30s
    healthcheck:
      test: ['CMD', 'node', '-e', 'fetch("http://127.0.0.1:3000/api/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))']
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 90s
```

说明：

- 容器时区固定为 `UTC`。数据库时间列存 UTC，展示层统一换算为北京时间，改动 `TZ` 会让新旧数据相差 8 小时。
- `./media` 必须落在持久化磁盘，容器重建不会丢失媒体文件。
- `DATABASE_URL` 的数据库主机按实际编排填写（同编排内为 `postgres`），端口只发布到 `127.0.0.1`，公网访问由反向代理转发。
- 健康检查只请求 `/api/health`，不查询数据库。

启动：

```bash
VOICEHUB_IMAGE=voicehub:$(date +%Y%m%d) docker compose up -d
```

## 7. 首次启动

容器命令为：

```bash
node scripts/deploy.js && node .output/server/index.mjs
```

`scripts/deploy.js` 在 `PREBUILT=true` 时跳过安装与构建，检查 `DATABASE_URL`、`JWT_SECRET`，执行 `scripts/db-sync.js` 完成数据库迁移，随后运行 `pnpm run create-admin`。迁移失败会终止启动，不会以不完整的表结构对外服务。

首次账号的两种创建方式：

- 容器启动时由 `scripts/deploy.js` 自动调用 `pnpm run create-admin`；
- 手动执行 `pnpm run create-admin`。

脚本只在不存在 `SUPER_ADMIN` 账号时创建，账号名为 `admin`，并设置 `forcePasswordChange: true`。首次登录后系统强制修改密码。

## 8. 验收检查点

```bash
curl -fsS http://127.0.0.1:3000/api/health          # 返回 200
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/login   # 返回 200
docker exec voicehub ls .output/public/images        # 含 logo.png、school-logo-light.png、校徽.png、校徽.webp
docker logs --tail 100 voicehub                      # 无迁移失败与 ERR_MODULE_NOT_FOUND
```

浏览器访问 `https://example.edu`，确认登录页可打开、Logo 与校徽正常显示、管理员首次登录被要求改密。任一项不满足时先查看容器日志，再按[常见问题](faq.md)排查。
