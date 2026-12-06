# 维护指南

本文覆盖生产环境的备份、恢复、回滚、存储清理、日志与升级操作。命令中的 `/srv/voicehub` 为部署目录占位，按实际路径替换。

## 1. 备份

### 数据库

```bash
mkdir -p /srv/voicehub/backup
pg_dump "$DATABASE_URL" -Fc -f /srv/voicehub/backup/voicehub-$(date +%F).dump
```

JSON 或纯 SQL 格式便于跨版本恢复：`pg_dump "$DATABASE_URL" -Fp -f ...sql`。

### 媒体文件

社区图片等媒体文件位于 `MEDIA_STORAGE_DIR`（默认 `./data/media`，容器内为 `/app/data/media`），与数据库分开备份：

```bash
tar -czf /srv/voicehub/backup/media-$(date +%F).tar.gz -C /srv/voicehub media
```

恢复媒体备份时保持属主 `1000:1000`（镜像以 uid 1000 运行）：

```bash
sudo tar -xzpf /srv/voicehub/backup/media-2026-01-01.tar.gz -C /srv/voicehub --owner=1000 --group=1000
ls -ld /srv/voicehub/media
```

`ls -ld` 抽查属主，不符时按[常见问题](faq.md)的 `chown` 步骤修正。

对象存储上的歌曲音频与封面由存储服务方负责备份，本地不重复打包。

### 定时任务

systemd timer 示例（`scripts/backup.sh` 由部署方编写，负责上文两条备份命令），按实际路径与执行用户修改：

```ini
# /etc/systemd/system/voicehub-backup.service
[Unit]
Description=VoiceHub 备份

[Service]
Type=oneshot
User=voicehub
EnvironmentFile=/srv/voicehub/.env
ExecStart=/srv/voicehub/scripts/backup.sh
```

```ini
# /etc/systemd/system/voicehub-backup.timer
[Unit]
Description=VoiceHub 每日备份

[Timer]
OnCalendar=*-*-* 03:30
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
systemctl daemon-reload && systemctl enable --now voicehub-backup.timer
```

应用内置的自动备份由后台「备份管理」触发，实现位于 `server/services/autoBackupService.ts`。数据库字段变更后须同步 `server/api/admin/backup/restore.post.ts` 与 `restore-chunk.post.ts` 的字段白名单，否则备份能导出但不能恢复。

## 2. 恢复

```bash
# 停止应用，避免写入竞争
docker compose stop voicehub

pg_restore --clean --if-exists -d "$DATABASE_URL" /srv/voicehub/backup/voicehub-2026-01-01.dump
tar -xzf /srv/voicehub/backup/media-2026-01-01.tar.gz -C /srv/voicehub

docker compose start voicehub
curl -fsS http://127.0.0.1:3000/api/health
```

`pg_restore` 报对象已存在时确认使用了 `--clean --if-exists`。恢复旧库后不要直接启动新镜像：先确认镜像版本与备份的迁移版本一致，再由 `scripts/deploy.js` 执行迁移。

## 3. 镜像回滚

每次升级保留旧 tag，回滚只需切换 `VOICEHUB_IMAGE` 并重建容器：

```bash
docker images | grep voicehub                       # 确认旧 tag 仍在
VOICEHUB_IMAGE=voicehub:20260101 docker compose up -d voicehub
```

回滚前执行一次数据库备份。数据库迁移只向前执行，旧镜像无法识别新增字段时，需同时恢复对应版本的数据库备份。

## 4. 存储清理

通用文件存储带清理队列，配置修改或文件删除后由队列异步回收：

- `GET /api/admin/storage/cleanup`：查询队列状态，实现 `storageCleanupStatus()`，需要 `storage:read`。
- `POST /api/admin/storage/cleanup/drain`：执行清理，`drainStorageCleanup({ retryAfterFailed: true })`，需要 `storage:write`。
- `POST /api/admin/storage/cleanup/requeue`：重新入队被挂起的清理任务，需要 `storage:write`。

对应文件：`server/api/admin/storage/cleanup.get.ts`、`server/api/admin/storage/cleanup/drain.post.ts`、`server/api/admin/storage/cleanup/requeue.post.ts`，实现见 `server/utils/storage/file-cleanup.ts`。后台存储设置页可直接触发这些端点。

## 5. 审计日志导出

管理员操作审计写入 `admin_audit_logs`，导出端点为 `GET /api/admin/audit-logs/export`：

```bash
curl -fsS -H "Authorization: Bearer <token>" \
  "https://example.edu/api/admin/audit-logs/export?format=csv" -o audit.csv
```

- `format` 支持 `csv` 与 `jsonl`，单次导出上限 `EXPORT_LIMIT = 20000` 行；
- 需要 `priv:audit` 权限，端点实现 `server/api/admin/audit-logs/export.get.ts`；
- 导出动作本身写审计记录，用于追踪敏感数据流出。

超过上限时按时间范围分段导出，查询条件构造见 `server/utils/log-query.ts`。

## 6. 日志查看

```bash
docker logs -f --tail 200 voicehub
docker logs --since 30m voicehub 2>&1 | grep -i 'error\|fail'
```

编排文件中日志驱动为 `json-file`，单文件 20MB、保留 3 个。应用内日志保留天数由后台日志设置控制，清理逻辑见 `server/utils/log-settings.ts` 与 `server/plugins/log-retention.ts`。`server/api/admin/log-management/` 相关端点需要 `priv:logs` 权限。

关键日志前缀：`[RateLimit]`（限流降级）、`[EmailCode]`（验证码存储降级）、`[Sentry]`（遥测初始化）、`[media-storage]`（媒体读写失败）、`[Instance ID]`（实例标识持久化失败）。

## 7. 升级流程

1. 备份数据库与媒体目录，记录当前镜像 tag；
2. 在构建机拉取新代码并构建镜像，按[首次部署](deployment-first-time.md)的方式传输与 `load`；
3. 修改 `VOICEHUB_IMAGE` 后执行 `docker compose up -d voicehub`；容器启动时 `scripts/deploy.js` 自动执行数据库迁移；
4. 冒烟检查：
   - `curl -fsS http://127.0.0.1:3000/api/health` 返回 200；
   - `/login` 可访问，登录与后台入口正常；
   - `docker logs --tail 100 voicehub` 无迁移失败、无 `ERR_MODULE_NOT_FOUND`；
   - 抽查一首歌曲播放、一次点歌提交、一条后台审计记录。
5. 出现异常时按上一节回滚镜像，必要时恢复数据库备份。

迁移失败时容器不会进入服务状态，旧容器在 `docker compose up -d` 之前仍在运行，先不要删除旧镜像。
