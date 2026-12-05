#!/bin/bash
# ---------------------------------------------------------------------------
# VoiceHub 备份 GFS 轮转（本地 cron 每天 03:50，幂等，可重复执行）
# 统一配置：从外部文件读取，脚本内不保存任何密钥。
#
# 分层策略：
#   服务器 daily   : 最近 7  份  —— 误删、近期故障（本脚本本地 rm 滚动）
#   服务器 weekly  : 最近 4  份  —— 稍晚发现的问题点（ISO 周首份，本脚本归档）
#   COS     daily   : 异地每日副本，WORM(COMPLIANCE) 保护 7 天
#   COS     monthly : 中长期历史基线，WORM(COMPLIANCE) 保护 365 天
#   日志            : 30 天滚动（独立 cron 的 find -mtime +30）
#
# 安全模型（2026-11-09 起，WORM + 权限隔离）：
#   - 使用 CAM 子账号密钥（VH_COS_CONF），仅允许 PutObject 到 daily/monthly 前缀，
#     显式 Deny 所有删除与改桶配置；主账号密钥不参与日常备份。
#   - 上传对象带 WORM（COMPLIANCE）保留头，桶已开启对象锁 + 版本控制，
#     保留期内任何账号（含主账号）不能删除数据版本。
#   - COS 侧滚动完全交给桶生命周期规则（daily 8d / monthly 366d 过期，
#     + 历史版本 30d + 删除标记清理）；保留期短于过期天数，到期自动解锁删除。
#     因此本脚本不调用任何 coscmd delete（子账号也无该权限）。
#
# 幂等：每周期只归档「该周期第一份可用 dump」，已存在则跳过；
#       本地清理仅按文件名排序保留最近 N 份，与执行次数无关。
# 兜底：当日 dump 缺失（TAT 未跑）→ 调 01 补生成；COS 缺当日/当月副本 → 补传。
# ---------------------------------------------------------------------------
VH_ENV_FILE=${VH_AUTOMATION_ENV:-/etc/voicehub/automation.env}
[ -r "$VH_ENV_FILE" ] && . "$VH_ENV_FILE"
VH_HOME=${VH_HOME:-/srv/voicehub}
set -uo pipefail

BK="$VH_HOME/backups"
WEEKLY="$BK/weekly"
CONF=${VH_COS_CONF:-/etc/voicehub/cos-backup.conf}
PREFIX=${VH_COS_PREFIX:-voicehub/}
COS_DAILY="${PREFIX}daily/"
COS_MONTHLY="${PREFIX}monthly/"

KEEP_DAILY=${VH_GFS_DAILY:-7}
KEEP_WEEKLY=${VH_GFS_WEEKLY:-4}
WORM_DAILY_DAYS=${VH_WORM_DAILY_DAYS:-7}
WORM_MONTHLY_DAYS=${VH_WORM_MONTHLY_DAYS:-365}
LOG="$BK/gfs-$(date +%Y%m%d).log"

mkdir -p "$WEEKLY"
exec >>"$LOG" 2>&1
echo "===== $(date '+%F %T') GFS 轮转开始 ====="

# 生成 WORM 保留头（COMPLIANCE，UTC ISO8601 到期时间）
worm_header() {
  local until
  until=$(date -u -d "+${1} days" +%Y-%m-%dT%H:%M:%SZ)
  printf '{"x-cos-object-lock-mode":"COMPLIANCE","x-cos-object-lock-retain-until-date":"%s"}' "$until"
}

# 列出某 COS 前缀下所有 .dump 对象 key（升序，仅用于「本月首份」判断与统计）
cos_dumps() {
  local pfx="$1" rx="${2:-.*}"
  coscmd -c "$CONF" list -a "$pfx" 2>/dev/null | awk 'NF>=2 {print $1}' \
    | grep -E "^${pfx//\//\\/}${rx}\.dump$" | sort
}

# 本地保留最近 keep 份（find，仅根目录，物理删除本地文件，不受 CAM 约束）
keep_local() {
  local glob="$1" keep="$2" total del i f
  mapfile -t arr < <(find "$BK" -maxdepth 1 -name "$glob" -type f 2>/dev/null | sort)
  total=${#arr[@]}; del=$((total - keep))
  if [ "$del" -gt 0 ]; then
    for ((i=0; i<del; i++)); do
      f=${arr[$i]}; rm -f "$f" "$f.sha256" && echo "  本地清理: $(basename "$f")"
    done
  fi
  echo "  [本地 $glob] 共 $total 份，保留最近 $keep 份，清理 $((del>0?del:0)) 份"
}

# ---- 0) 兜底：当日 dump 缺失则补生成 ----
TODAY=$(date +%Y%m%d)
DUMP=$(ls -1t "$BK"/vh-"$TODAY"-*.dump 2>/dev/null | head -1)
if [ -z "$DUMP" ]; then
  echo "  ⚠ 当日 dump 缺失，调用 01-db-backup.sh 补生成"
  bash "$VH_HOME/automation/01-db-backup.sh" || echo "  ⚠ 补生成失败，继续尝试轮转"
  DUMP=$(ls -1t "$BK"/vh-"$TODAY"-*.dump 2>/dev/null | head -1)
fi
if [ -z "$DUMP" ]; then echo "FAIL 无可用 dump，终止轮转"; exit 1; fi
NAME=$(basename "$DUMP")
echo "  今日 dump: $NAME"

HAVE_COS=0
command -v coscmd >/dev/null 2>&1 && [ -f "$CONF" ] && HAVE_COS=1

# cos_up <local> <key> <worm_days>：查重 + 带 WORM 头上传 + 3 次重试 + 回读校验
cos_up() {
  local src="$1" key="$2" wd="$3" i hdr
  [ "$HAVE_COS" = "1" ] || return 1
  coscmd -c "$CONF" info "$key" >/dev/null 2>&1 && return 0
  hdr=$(worm_header "$wd")
  for i in 1 2 3; do
    if coscmd -c "$CONF" upload "$src" "$key" -H "$hdr" >/dev/null 2>&1 \
       && coscmd -c "$CONF" info "$key" >/dev/null 2>&1; then
      echo "  COS 上传(WORM ${wd}d): $key"; return 0
    fi
    sleep $((i*3))
  done
  echo "  ⚠ COS 上传失败: $key"; return 1
}

# ---- 1) 服务器 weekly：本 ISO 周首份，保留最近 4 份 ----
WK=$(date +%G-W%V)
if ! ls "$WEEKLY"/wk-"$WK"-*.dump >/dev/null 2>&1; then
  cp -p "$DUMP" "$WEEKLY/wk-$WK-$NAME" && echo "  周归档: wk-$WK-$NAME"
  [ -f "$DUMP.sha256" ] && cp -p "$DUMP.sha256" "$WEEKLY/wk-$WK-$NAME.sha256"
fi
mapfile -t warr < <(find "$WEEKLY" -maxdepth 1 -name 'wk-*.dump' -type f | sort)
wdel=$((${#warr[@]} - KEEP_WEEKLY))
if [ "$wdel" -gt 0 ]; then
  for ((i=0; i<wdel; i++)); do
    f=${warr[$i]}; rm -f "$f" "$f.sha256" && echo "  本地周清理: $(basename "$f")"
  done
fi
echo "  [weekly] 现有 $(( ${#warr[@]} - (wdel>0?wdel:0) )) 份，保留最近 $KEEP_WEEKLY 份"

# ---- 2) 服务器 daily：保留最近 7 份 ----
keep_local 'vh-*.dump' "$KEEP_DAILY"

# ---- 3) COS daily + monthly：只上传（带 WORM 锁），滚动交给桶生命周期 ----
if [ "$HAVE_COS" = "1" ]; then
  cos_up "$DUMP" "$COS_DAILY$NAME" "$WORM_DAILY_DAYS"
  [ -f "$DUMP.sha256" ] && cos_up "$DUMP.sha256" "$COS_DAILY$NAME.sha256" "$WORM_DAILY_DAYS"

  MO=$(date +%Y-%m)
  MKEY="${COS_MONTHLY}mo-$MO-$NAME"
  if ! cos_dumps "$COS_MONTHLY" "mo-$MO-.*" | grep -q .; then
    cos_up "$DUMP" "$MKEY" "$WORM_MONTHLY_DAYS"
    [ -f "$DUMP.sha256" ] && cos_up "$DUMP.sha256" "$MKEY.sha256" "$WORM_MONTHLY_DAYS"
  fi
  echo "  [COS] daily=$(cos_dumps "$COS_DAILY" 'vh-[0-9]{8}-[0-9]{6}' | wc -l) 份 / monthly=$(cos_dumps "$COS_MONTHLY" 'mo-[0-9]{4}-[0-9]{2}-.*' | wc -l) 份，滚动由桶生命周期托管"
else
  echo "  ⚠ COS 不可用，跳过异地副本与月度归档（本地层次照常）"
fi

# ---- 4) 清理孤立 sha256（无对应 dump，仅本地）----
for f in "$BK"/vh-*.dump.sha256 "$WEEKLY"/wk-*.dump.sha256; do
  [ -e "$f" ] || continue
  [ -e "${f%.sha256}" ] || { rm -f "$f"; echo "  清理孤立校验: $(basename "$f")"; }
done

echo "  最终：服务器 daily=$(find "$BK" -maxdepth 1 -name 'vh-*.dump' | wc -l) weekly=$(find "$WEEKLY" -maxdepth 1 -name 'wk-*.dump' | wc -l)"
echo "===== $(date '+%F %T') GFS 轮转完成 ====="
