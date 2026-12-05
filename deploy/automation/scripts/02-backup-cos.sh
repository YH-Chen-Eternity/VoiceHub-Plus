#!/bin/bash
# ---------------------------------------------------------------------------
# VoiceHub 备份异地同步到腾讯云 COS（腾讯云 TAT，每天 03:30 北京时间）
# 统一配置：从外部文件读取，脚本内不保存任何密钥。
#
# 安全模型（2026-11-09 起，WORM + 权限隔离）：
#   - 使用 CAM 子账号密钥（VH_COS_CONF），仅允许 PutObject 到 daily/monthly 前缀，
#     显式 Deny 所有删除与改桶配置；主账号密钥不参与日常备份。
#   - 上传对象带 WORM（COMPLIANCE）保留头，保留期 = 上传时刻 + VH_WORM_DAILY_DAYS；
#     桶已开启对象锁与版本控制，保留期内任何账号（含主账号）不可删除。
#   - COS 侧滚动清理完全交给桶生命周期规则（daily 8d / monthly 366d），
#     本脚本与 07-backup-gfs.sh 均不调用任何 coscmd delete。
#
# 幂等：远端已存在同名对象则跳过；失败重试 3 次并回读校验；同步 sha256。
# ---------------------------------------------------------------------------
VH_ENV_FILE=${VH_AUTOMATION_ENV:-/etc/voicehub/automation.env}
[ -r "$VH_ENV_FILE" ] && . "$VH_ENV_FILE"
VH_HOME=${VH_HOME:-/srv/voicehub}
set -uo pipefail
BK="$VH_HOME/backups"
CONF=${VH_COS_CONF:-/etc/voicehub/cos-backup.conf}
PREFIX=${VH_COS_PREFIX:-voicehub/}
DAILY_PREFIX="${PREFIX}daily/"
WORM_DAYS=${VH_WORM_DAILY_DAYS:-7}
DUMP=$(ls -1t "$BK"/vh-*.dump 2>/dev/null | head -1)
[ -n "$DUMP" ] || { echo "SKIP 没有可上传的备份"; exit 0; }
command -v coscmd >/dev/null 2>&1 || { echo "FAIL coscmd 未安装"; exit 1; }
[ -f "$CONF" ] || { echo "SKIP COS 未配置（缺少 $CONF）"; exit 0; }

NAME=$(basename "$DUMP")
KEY="$DAILY_PREFIX$NAME"
SHA=$(cut -d' ' -f1 "$DUMP.sha256" 2>/dev/null || true)

# 生成 WORM 保留头（COMPLIANCE，UTC ISO8601 到期时间）
worm_header() {
  local until
  until=$(date -u -d "+${1} days" +%Y-%m-%dT%H:%M:%SZ)
  printf '{"x-cos-object-lock-mode":"COMPLIANCE","x-cos-object-lock-retain-until-date":"%s"}' "$until"
}
HDR=$(worm_header "$WORM_DAYS")

upload_one() {  # upload_one <local> <key>
  local src="$1" key="$2" i
  coscmd -c "$CONF" info "$key" >/dev/null 2>&1 && return 0
  for i in 1 2 3; do
    if coscmd -c "$CONF" upload "$src" "$key" -H "$HDR" >/dev/null 2>&1 \
       && coscmd -c "$CONF" info "$key" >/dev/null 2>&1; then
      return 0
    fi
    echo "  第 $i 次上传失败，$((i*5)) 秒后重试"
    sleep $((i*5))
  done
  return 1
}

if coscmd -c "$CONF" info "$KEY" >/dev/null 2>&1; then
  echo "PASS 远端已存在，跳过上传: $KEY"
else
  if upload_one "$DUMP" "$KEY"; then
    echo "PASS 已上传 COS（WORM ${WORM_DAYS}d）: $KEY（$(du -h "$DUMP" | cut -f1)）"
  else
    echo "FAIL COS 上传失败（已重试 3 次）"; exit 1
  fi
fi

if [ -f "$DUMP.sha256" ]; then
  if upload_one "$DUMP.sha256" "$KEY.sha256"; then
    echo "PASS 已上传校验文件: $KEY.sha256"
  fi
fi
[ -n "$SHA" ] && echo "$NAME $SHA" > /tmp/.cos-last-upload
echo "PASS COS 每日副本同步完成（COS 滚动由桶生命周期托管）"
