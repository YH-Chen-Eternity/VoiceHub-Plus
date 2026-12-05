#!/bin/bash
# ---------------------------------------------------------------------------
# VoiceHub 每日数据库备份（腾讯云 TAT，每天 03:15 北京时间）
# 统一配置：从外部文件读取，脚本内不保存任何密钥。
#
# GFS 策略说明：
#   本脚本只负责「生成当日 dump + 完整性校验 + sha256」。
#   分层归档与保留清理统一由 07-backup-gfs.sh（本地 cron 03:50）幂等执行，
#   避免 TAT 与本地 cron 两套清理逻辑互相打架。
# ---------------------------------------------------------------------------
VH_ENV_FILE=${VH_AUTOMATION_ENV:-/etc/voicehub/automation.env}
[ -r "$VH_ENV_FILE" ] && . "$VH_ENV_FILE"
VH_HOME=${VH_HOME:-/srv/voicehub}
set -uo pipefail
BK="$VH_HOME/backups"
TS=$(date +%Y%m%d-%H%M%S)
DUMP="$BK/vh-$TS.dump"
mkdir -p "$BK"
cd "$VH_HOME" || { echo "FAIL 工作目录不存在"; exit 1; }

PGCMD='pg_dump -U voicehub -d voicehub -Fc -Z 9 -f /tmp/vh.dump && pg_restore -l /tmp/vh.dump >/dev/null'
if ! docker exec voicehub-postgres sh -c "$PGCMD"; then
  echo "FAIL pg_dump 失败或备份文件未通过完整性校验"; exit 1
fi
docker cp voicehub-postgres:/tmp/vh.dump "$DUMP" >/dev/null || { echo "FAIL 备份文件复制失败"; exit 1; }
docker exec voicehub-postgres rm -f /tmp/vh.dump >/dev/null 2>&1
chmod 600 "$DUMP"

SIZE=$(stat -c%s "$DUMP")
if [ "$SIZE" -lt 50000 ]; then echo "FAIL 备份文件过小"; exit 1; fi
SHA=$(sha256sum "$DUMP" | cut -d' ' -f1)
BASE=$(basename "$DUMP")
printf '%s  %s\n' "$SHA" "$BASE" > "$DUMP.sha256"
chmod 600 "$DUMP.sha256"

HUMAN=$(numfmt --to=iec "$SIZE")
SHORT=${SHA:0:12}
ROWS=$(docker exec voicehub-postgres psql -U voicehub -d voicehub -tAc 'select count(*) from "User"' 2>/dev/null || echo 0)
echo "PASS 备份完成 ${BASE} (${HUMAN}, sha256 ${SHORT}) 用户=${ROWS}; 分层与清理由 07-backup-gfs.sh 执行"
