#!/bin/bash
# ---------------------------------------------------------------------------
# VoiceHub 看门狗：健康检查 + 自动恢复（systemd timer 调用，建议每 2 分钟）
# 覆盖五类故障：应用 HTTP 无响应、WAF 入口不可达、容器退出、内存占用过高、磁盘占用过高。
# 站点信息与告警凭据从外部文件读取，脚本内不含任何密钥。
# 部署与说明见 deploy/automation/README.md
# ---------------------------------------------------------------------------
VH_ENV_FILE=${VH_AUTOMATION_ENV:-/etc/voicehub/automation.env}
[ -r "$VH_ENV_FILE" ] && . "$VH_ENV_FILE"
VH_HOME=${VH_HOME:-/srv/voicehub}
set -uo pipefail

APP_URL=${VH_HEALTH_URL:-http://127.0.0.1:3000/api/health}
STATE_DIR=${VH_STATE_DIR:-/var/lib/voicehub-watchdog}
LOG="$VH_HOME/backups/watchdog.log"
MAIL=${VH_MAIL_BIN:-}
FAIL_FILE="$STATE_DIR/app-fail"
RESTART_AT_FILE="$STATE_DIR/last-restart"
MAX_FAILS=${VH_MAX_FAILS:-2}
COOLDOWN=${VH_RESTART_COOLDOWN:-300}
DISK_MAX=${VH_DISK_MAX_PERCENT:-90}
DISK_ALERT_COOLDOWN=${VH_DISK_ALERT_COOLDOWN:-3600}
DISK_ALERT_AT="$STATE_DIR/disk-alert-at"
DISK_MOUNT=${VH_DISK_MOUNT_POINT:-/}
# 先规范化为无尾斜杠形式（根目录除外），避免 /mnt/data/ 与 /mnt/data 被当成两个值
while [[ "$DISK_MOUNT" == */ && "$DISK_MOUNT" != "/" ]]; do DISK_MOUNT=${DISK_MOUNT%/}; done
# 只允许绝对路径与 [A-Za-z0-9._/-]，且不得含 ..、连续斜杠、必须真实存在：
# 否则 df 可能落到意外分区、被元字符干扰，或静默失败
if [[ ! "$DISK_MOUNT" =~ ^/[A-Za-z0-9._/-]*$ ]] || [[ "$DISK_MOUNT" == *..* ]] || [[ "$DISK_MOUNT" == *//* ]] || [ ! -d "$DISK_MOUNT" ]; then
  printf 'VH_DISK_MOUNT_POINT 需为存在的绝对路径、仅含字母数字/._- 且不含 ..（当前：%s），本轮跳过磁盘检查\n' "$DISK_MOUNT" >&2
  DISK_MOUNT=""
fi
MEM_MAX=${VH_MEM_MAX_PERCENT:-85}
MEM_ALERT_COOLDOWN=${VH_MEM_ALERT_COOLDOWN:-1800}
MEM_ALERT_AT="$STATE_DIR/mem-alert-at"
# WAF 入口（经 tengine）探测：与应用直连互补，用于发现「应用活着但 WAF 挂了」的盲区
#
# 主机名必须规范化后再用：回退探测时 waf_ok() 会拼 --resolve "host:443:127.0.0.1"，
# 若 host 自带端口（VH_SITE_HOST 误写成 example.com:8443）或带路径，拼出来会变成
# 四段式非法值，curl 直接失败，导致「WAF 探测永远不可达」→ 每轮都误重启 tengine。
# 这里统一剥离协议、路径、端口与空白；IPv6 因 --resolve 语法差异不在此支持。
normalize_waf_host() {
  local h=${1:-}
  h=${h#https://}; h=${h#http://}
  h=${h%%/*}
  # IPv6 字面量（[::1] 形式，或裸地址含两个以上冒号）直接放弃：
  # --resolve 的 IPv6 写法是 [host]:port:addr，与这里的三段式不同，本脚本只处理 IPv4/域名。
  # 若不在这里拦下，2001:db8::1 会被下面的 *:* 截成 "2001"，变成一个看似合法的主机名。
  case "$h" in
    \[*\]*|*:*:*) return ;;
  esac
  case "$h" in
    *:*) h=${h%%:*} ;;
  esac
  h=$(printf '%s' "$h" | tr -d '[:space:]')
  # 去掉末尾点：example.com. 是合法的 FQDN 绝对写法，与 example.com 等价，
  # 留着会让白名单判为非法、探测整段被跳过
  printf '%s' "${h%.}"
}
WAF_HOST=$(normalize_waf_host "${VH_SITE_HOST:-}")
[ -z "$WAF_HOST" ] && WAF_HOST=$(normalize_waf_host "${VH_SITE_URL:-}")
# normalize 对 IPv6 字面量返回空；单独提示一句，避免运维以为是配置写错
case "${VH_SITE_HOST:-${VH_SITE_URL:-}}" in
  \[*\]*|*:*:*) printf 'WAF_HOST 为 IPv6 字面量（%s），--resolve 三段式语法不支持，本轮跳过 WAF 探测\n' "${VH_SITE_HOST:-${VH_SITE_URL:-}}" >&2 ;;
esac
# 主机名白名单按 RFC 1123 逐标签校验：字母数字开头结尾，中间可含连字符，标签间用点分隔。
# 允许单标签（localhost / 内网短名）与 IPv4（点分数字天然满足）。
# 不含下划线、不以连字符开头结尾、不含空标签（连续点）：这些形式都拿不到 TLS 证书，
# 探测必然校验失败，连续失败会累加到阈值并误重启 tengine——正是本段要消除的故障模式。
# 内网命名请改用短名或 IPv4；确需自签证书时改用 VH_WAF_URL 直接指定完整地址。
_LABEL='[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?'
if [ -n "$WAF_HOST" ] && ! printf '%s' "$WAF_HOST" | grep -qE "^$_LABEL(\\.$_LABEL)*$"; then
  printf 'WAF_HOST 非法（%s），本轮跳过 WAF 探测\n' "$WAF_HOST" >&2
  WAF_HOST=""
fi
# 探测端口：--resolve 的端口必须与 URL 端口一致，非 443 部署需显式指定
WAF_PORT=${VH_WAF_PORT:-443}
if ! [[ "$WAF_PORT" =~ ^[0-9]+$ ]] || [ "$WAF_PORT" -lt 1 ] || [ "$WAF_PORT" -gt 65535 ]; then
  printf 'VH_WAF_PORT 非法（%s），回退为 443\n' "$WAF_PORT" >&2
  WAF_PORT=443
fi
WAF_URL=${VH_WAF_URL:-}
# URL 里若显式写了端口，以它为准：--resolve 的端口必须与 URL 一致，否则证书/连接必然失败
if [ -n "$WAF_URL" ]; then
  url_port=$(printf '%s' "$WAF_URL" | sed -nE 's#^[a-zA-Z]+://[^/:]+:([0-9]+)(/|$).*#\1#p')
  if [ -n "$url_port" ] && [ "$url_port" != "$WAF_PORT" ]; then
    printf 'VH_WAF_URL 端口（%s）与 VH_WAF_PORT（%s）不一致，按 URL 的端口探测\n' "$url_port" "$WAF_PORT" >&2
    WAF_PORT=$url_port
  fi
fi
if [ -z "$WAF_URL" ] && [ -n "$WAF_HOST" ]; then
  if [ "$WAF_PORT" = "443" ]; then WAF_URL="https://$WAF_HOST/api/health"
  else WAF_URL="https://$WAF_HOST:$WAF_PORT/api/health"; fi
fi
WAF_FAIL_FILE="$STATE_DIR/waf-fail"
WAF_RESTART_AT_FILE="$STATE_DIR/waf-last-restart"
WAF_MAX_FAILS=${VH_WAF_MAX_FAILS:-3}
WAF_COOLDOWN=${VH_WAF_RESTART_COOLDOWN:-600}
# 熔断：单轮最多重启次数，超过后进入长冷却，避免「每 10 分钟重启一次」的风暴与告警刷屏
WAF_MAX_RESTARTS=${VH_WAF_MAX_RESTARTS:-3}
WAF_CIRCUIT_COOLDOWN=${VH_WAF_CIRCUIT_COOLDOWN:-3600}
WAF_RESTART_COUNT_FILE="$STATE_DIR/waf-restart-count"
WAF_CIRCUIT_AT="$STATE_DIR/waf-circuit-at"
SAFELINE_HOME=${VH_SAFELINE_HOME:-/data/safeline}
# 未恢复时以非 0 退出，让 systemctl status / 监控看到失败（日志与邮件之外的第二信号）
RC=0

TS=$(date '+%F %T')
if [ ! -d "$VH_HOME" ]; then
  printf '%s VH_HOME 不存在：%s，跳过恢复\n' "$TS" "$VH_HOME" >&2
  exit 1
fi
mkdir -p "$STATE_DIR" "$(dirname "$LOG")" || {
  printf '%s 无法创建状态目录或日志目录（%s / %s），退出\n' "$TS" "$STATE_DIR" "$(dirname "$LOG")" >&2
  exit 1
}
log() { printf '%s %s\n' "$TS" "$*" >> "$LOG"; }

notify() {
  [ -n "$MAIL" ] && [ -x "$MAIL" ] || return 0
  printf '%s\n' "$2" | "$MAIL" "$1" >/dev/null 2>&1 || true
}

state() { docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null; }
app_ok() { curl -fsS -m 5 -o /dev/null "$APP_URL"; }
# WAF 可达性探测：优先走公网真实解析，仅当公网不通才回退 --resolve 回环。
#
# 【根因，勿回退到「固定回环 + 内部重试」】
# 上一版用 --resolve 把域名固定回环到 127.0.0.1，本机回环源的高频健康探测被雷池 CC 防护
# 识别为攻击并限流成 429（返回 sl-session 挑战页、不含健康 JSON）。再叠加内部重试 3 次，
# 请求频率翻倍，形成「探测→429→判定不可达→重启 tengine→再探测→再 429」的死循环，
# 最终连续失败 95 次触发熔断。而同一时刻从公网域名访问 /api/health 稳定 200。
#
# 【判据】WAF 正在处理请求（能拿到 HTTP 响应码，含 429/403 限流与挑战）即说明 tengine 活着，
# 绝不能判定为不可达、更不能重启；只有连接层完全拿不到响应（000/超时）才算真正不可达。
# 应用本身健康由 app_ok() 用直连 health 单独保证，不依赖 WAF 探测的响应体。
waf_ok() {
  local body code
  # 1) 公网真实解析：走完整 WAF 链路，源 IP 是公网出口，不会被当本机高频探测限流。
  body=$(curl -sS -m 10 -w '\n%{http_code}' "$WAF_URL" 2>/dev/null)
  code=${body##*$'\n'}
  case "$code" in
    200|429|403|301|302|307|308|4??|5??) return 0 ;;  # 拿到响应即 WAF 在干活
  esac
  # 2) 公网解析偶发不通时，回退回环单次确认（不重试，避免自触发限流风暴）
  body=$(curl -sS -m 8 --resolve "$WAF_HOST:$WAF_PORT:127.0.0.1" -w '\n%{http_code}' "$WAF_URL" 2>/dev/null)
  code=${body##*$'\n'}
  case "$code" in
    200|429|403|301|302|307|308|4??|5??) return 0 ;;
  esac
  return 1
}

# ---- 1) 应用存活：连续失败达阈值后重启（带冷却，防重启风暴）----
if app_ok; then
  prev=$(cat "$FAIL_FILE" 2>/dev/null || echo 0)
  [ "${prev:-0}" -ge "$MAX_FAILS" ] && log "应用恢复响应（此前连续失败 $prev 次）"
  echo 0 > "$FAIL_FILE"
else
  fails=$(( $(cat "$FAIL_FILE" 2>/dev/null || echo 0) + 1 ))
  echo "$fails" > "$FAIL_FILE"
  log "健康检查失败：$APP_URL（连续 $fails 次）"
  if [ "$fails" -ge "$MAX_FAILS" ]; then
    now=$(date +%s)
    last=$(cat "$RESTART_AT_FILE" 2>/dev/null || echo 0)
    if [ $((now - last)) -lt "$COOLDOWN" ]; then
      log "距上次自动重启不足 ${COOLDOWN}s，跳过本次重启"
    else
      log "重启应用容器 voicehub"
      echo "$now" > "$RESTART_AT_FILE"
      case "$(state voicehub)" in
        running|restarting)
          docker restart voicehub >/dev/null 2>&1
          rc=$?
          ;;
        *)
          ( cd "$VH_HOME" && docker compose up -d voicehub ) >/dev/null 2>&1
          rc=$?
          ;;
      esac
      if [ "$rc" -ne 0 ]; then
        RC=1
        log "容器恢复命令失败（退出码 $rc）"
        notify "[VoiceHub] 自动恢复命令失败" "时间：$TS
命令退出码：$rc
请检查 docker 权限与 compose 文件"
      fi
      # 最长等待 120s：冷启动含依赖等待与迁移，短于 start_period 易误判失败
      for _ in $(seq 1 24); do
        sleep 5
        app_ok && break
      done
      if app_ok; then
        log "重启后恢复响应"
        echo 0 > "$FAIL_FILE"
        notify "[VoiceHub] 应用已自动重启恢复" "时间：$TS
连续失败：$fails 次
动作：docker restart voicehub
结果：健康检查通过"
      else
        RC=1
        log "重启后仍未恢复，需人工介入"
        notify "[VoiceHub] 应用自动重启失败" "时间：$TS
连续失败：$fails 次
动作：docker restart voicehub
结果：仍不可用，请登录主机检查 docker logs voicehub"
      fi
    fi
  fi
fi

# ---- 2) WAF 入口：应用直连健康但经 tengine 不可达时，判定为 WAF 层故障 ----
# 这是原脚本的盲区：健康检查直连 3000 端口，tengine 挂掉时仍报「健康」，而用户已无法访问。
if [ -n "$WAF_URL" ] && [ -n "$WAF_HOST" ]; then
  if waf_ok; then
    prev=$(cat "$WAF_FAIL_FILE" 2>/dev/null || echo 0)
    [ "${prev:-0}" -ge "$WAF_MAX_FAILS" ] && log "WAF 入口恢复可达（此前连续失败 $prev 次）"
    echo 0 > "$WAF_FAIL_FILE"
    # 恢复后重置重启计数与熔断状态，让下一轮故障能正常触发恢复
    echo 0 > "$WAF_RESTART_COUNT_FILE"
    rm -f "$WAF_CIRCUIT_AT"
  else
    wf=$(( $(cat "$WAF_FAIL_FILE" 2>/dev/null || echo 0) + 1 ))
    echo "$wf" > "$WAF_FAIL_FILE"
    # 此处重新探测而非复用第 1 段结果：第 1 段可能刚重启过应用，
    # 需要反映重启之后的真实状态，否则会用旧状态误判 tengine 该不该重启
    a_ok=0; app_ok && a_ok=1
    if [ "$a_ok" -eq 1 ]; then a_desc="健康"; else a_desc="异常"; fi
    log "WAF 入口不可达：$WAF_URL（连续 $wf 次；应用直连 $a_desc）"
    if [ "$wf" -ge "$WAF_MAX_FAILS" ]; then
      if [ "$a_ok" -ne 1 ]; then
        # 应用自身异常时由第 1 段负责恢复，此处不重复动作，避免双重重启
        log "应用直连同时异常，交由应用恢复逻辑处理，暂不重启 tengine"
      else
        now=$(date +%s)
        circuit_at=$(cat "$WAF_CIRCUIT_AT" 2>/dev/null || echo 0)
        in_circuit=0
        if [ "$circuit_at" -gt 0 ]; then
          if [ $((now - circuit_at)) -lt "$WAF_CIRCUIT_COOLDOWN" ]; then
            in_circuit=1
          else
            # 熔断期满：清状态、重置计数，重新进入正常恢复流程
            rm -f "$WAF_CIRCUIT_AT"
            echo 0 > "$WAF_RESTART_COUNT_FILE"
            log "WAF 熔断冷却期满，重置重启计数并重新尝试恢复"
          fi
        fi
        if [ "$in_circuit" -eq 1 ]; then
          left=$(( (WAF_CIRCUIT_COOLDOWN - now + circuit_at) / 60 ))
          [ "$left" -lt 1 ] && left=1
          log "WAF 熔断冷却中（约剩余 ${left} 分钟），跳过本次重启与告警"
        else
          rcnt=$(cat "$WAF_RESTART_COUNT_FILE" 2>/dev/null || echo 0)
          if [ "$rcnt" -ge "$WAF_MAX_RESTARTS" ]; then
            # 达到单轮重启上限：进入熔断，只告警一次，停止重启风暴与刷屏
            echo "$now" > "$WAF_CIRCUIT_AT"
            RC=1
            log "WAF 连续重启 $rcnt 次仍不可达，进入 ${WAF_CIRCUIT_COOLDOWN}s 熔断，停止重启风暴"
            notify "[VoiceHub] WAF 入口多次自愈失败，已熔断" "时间：$TS
连续失败：$wf 次
本轮已重启 tengine：$rcnt 次
动作：暂停自动重启 ${WAF_CIRCUIT_COOLDOWN}s，避免重启风暴
结果：仍不可达，请登录主机检查 docker logs safeline-tengine 与 detector 日志"
          else
            last=$(cat "$WAF_RESTART_AT_FILE" 2>/dev/null || echo 0)
            if [ $((now - last)) -lt "$WAF_COOLDOWN" ]; then
              log "距上次重启 tengine 不足 ${WAF_COOLDOWN}s，跳过本次重启"
            else
              log "应用健康但 WAF 不可达，重启 safeline-tengine（本轮第 $((rcnt + 1)) 次）"
              echo "$now" > "$WAF_RESTART_AT_FILE"
              echo "$((rcnt + 1))" > "$WAF_RESTART_COUNT_FILE"
              if docker restart safeline-tengine >/dev/null 2>&1; then
                # tcd 就绪较慢，等待从 60s 延长到 120s
                for _ in $(seq 1 24); do
                  sleep 5
                  waf_ok && break
                done
                if waf_ok; then
                  echo 0 > "$WAF_FAIL_FILE"
                  echo 0 > "$WAF_RESTART_COUNT_FILE"
                  rm -f "$WAF_CIRCUIT_AT"
                  log "重启 tengine 后 WAF 恢复可达"
                  notify "[VoiceHub] WAF 入口已自动重启恢复" "时间：$TS
连续失败：$wf 次
动作：docker restart safeline-tengine
结果：经 WAF 访问恢复 200"
                else
                  RC=1
                  log "重启 tengine 后仍不可达，本轮已重启 $((rcnt + 1))/$WAF_MAX_RESTARTS 次"
                fi
              else
                RC=1
                log "tengine 重启命令失败"
                notify "[VoiceHub] WAF 容器重启失败" "时间：$TS
容器：safeline-tengine
请检查 docker 权限与该容器状态"
              fi
            fi
          fi
        fi
      fi
    fi
  fi
fi

# ---- 3) 容器存活：非 running 时拉起（restart 策略之外的兜底）----
# 覆盖应用依赖与应用本体之外的网关组件；容器不存在时跳过（未安装该组件）
safeline_svc() {
  case "$1" in
    safeline-pg) echo postgres ;;
    safeline-mgt) echo mgt ;;
    safeline-detector) echo detect ;;
    safeline-tengine) echo tengine ;;
    safeline-chaos) echo chaos ;;
    safeline-luigi) echo luigi ;;
    safeline-fvm) echo fvm ;;
    *) echo "" ;;
  esac
}

for c in voicehub-postgres voicehub-redis voicehub-rewriter \
         safeline-tengine safeline-detector safeline-mgt \
         safeline-chaos safeline-pg safeline-luigi safeline-fvm; do
  st=$(state "$c")
  # 容器不存在（未安装）视为正常，不告警；只有「该有却没有/已退出」才是故障
  [ -z "$st" ] && continue
  case "$st" in
    running|restarting|created) ;;
    *)
      log "容器 $c 状态异常（${st:-不存在}），尝试拉起"
      # 先单容器 start，避免 compose up 连带拉起其他服务；start 失败再走对应 compose
      started=0
      if docker start "$c" >/dev/null 2>&1; then
        started=1
      else
        case "$c" in
          voicehub-*)
            ( cd "$VH_HOME" && docker compose up -d "${c#voicehub-}" ) >/dev/null 2>&1 && started=1
            ;;
          safeline-*)
            svc=$(safeline_svc "$c")
            if [ -n "$svc" ] && [ -f "$SAFELINE_HOME/docker-compose.yaml" ]; then
              ( cd "$SAFELINE_HOME" && docker compose up -d "$svc" ) >/dev/null 2>&1 && started=1
            fi
            ;;
        esac
      fi
      # 成功/失败通知互斥：两种方式都失败时不能再发「已自动拉起」，否则运维会收到互相矛盾的告警
      if [ "$started" -eq 1 ]; then
        notify "[VoiceHub] 容器已自动拉起" "时间：$TS
容器：$c
原状态：${st:-不存在}"
      else
        RC=1
        log "容器 $c 拉起失败"
        notify "[VoiceHub] 容器拉起失败" "时间：$TS
容器：$c
请登录主机检查 compose 配置与容器日志"
      fi
      ;;
  esac
done

# ---- 4) 内存保护：占用超阈值时告警（含占用最高的容器），仅告警不重启 ----
# 只发日志与邮件、不置 RC=1：内存高水位常为持续状态，让监控长期红会掩盖真正的故障信号
# 用 MemAvailable 算真实占用：free 的 used 把 buff/cache 计入，在缓存大的机器上会虚高误报；
# MemAvailable 已扣除可回收缓存，更贴近「应用真正拿不到内存」的压力。
mem_pct() {
  awk '/MemTotal/{t=$2}/MemAvailable/{a=$2}END{if(t>0)printf "%d",(t-a)*100/t}' /proc/meminfo 2>/dev/null
}
swap_pct() {
  awk '/SwapTotal/{t=$2}/SwapFree/{f=$2}END{if(t>0)printf "%d",(t-f)*100/t}' /proc/meminfo 2>/dev/null
}
mem_used=$(mem_pct)
swap_used=$(swap_pct)
if [[ "${mem_used:-}" =~ ^[0-9]+$ ]] && [ "$mem_used" -ge "$MEM_MAX" ]; then
  now=$(date +%s)
  last=$(cat "$MEM_ALERT_AT" 2>/dev/null || echo 0)
  if [ $((now - last)) -ge "$MEM_ALERT_COOLDOWN" ]; then
    echo "$now" > "$MEM_ALERT_AT"
    # 按内存占比降序列出，避免 head -5 取到 docker 默认顺序而漏掉真正的大头
    top=$(docker stats --no-stream --format '{{.MemPerc}}|{{.Name}}|{{.MemUsage}}' 2>/dev/null \
            | sed 's/%//' | sort -t'|' -k1,1gr | head -5 \
            | awk -F'|' '{gsub(/^ +| +$/,"",$1); printf "%s=%s(%s%%) ",$2,$3,$1}' | sed 's/ $//')
    log "内存占用 ${mem_used}% ≥ ${MEM_MAX}%（swap ${swap_used}%，按可用内存计）：$top"
    notify "[VoiceHub] 内存占用告警" "时间：$TS
内存占用：${mem_used}%（阈值 ${MEM_MAX}%，按可用内存计算）
Swap 占用：${swap_used}%（持续偏高说明物理内存已不够用）
占用最高容器：$top
提示：优先处理占用最高的容器；若普遍偏高，说明主机内存不足，需扩容或迁移部分服务"
  else
    log "内存占用 ${mem_used}% ≥ ${MEM_MAX}%（距上次告警不足 ${MEM_ALERT_COOLDOWN}s，不重复发送）"
  fi
fi

# ---- 5) 磁盘保护：占用超阈值时清理悬空镜像与构建缓存 ----
# df 输出异常（非纯数字）时跳过，避免 [ -ge ] 语法报错中断脚本
# 默认检查 /，但备份与镜像通常落在数据盘，可用 VH_DISK_MOUNT_POINT 指向真实分区
disk_pct() { [ -n "$DISK_MOUNT" ] || return 0; df -P "$DISK_MOUNT" 2>/dev/null | awk 'NR==2 {gsub(/%/, "", $5); print $5}'; }
used=$(disk_pct)
if [ -n "$DISK_MOUNT" ] && [[ "${used:-}" =~ ^[0-9]+$ ]] && [ "$used" -ge "$DISK_MAX" ]; then
  log "分区 $DISK_MOUNT 占用 ${used}% ≥ ${DISK_MAX}%，清理悬空镜像与构建缓存"
  prune_rc=0
  # 保留失败时的错误上下文：全丢到 /dev/null 会让"清理失败"变成不可排查的黑盒。
  # 每行加前缀写入，保留结构（哪一层、什么原因各占一行）；超过 50 行时截断并注明，
  # 避免大量悬空层时把日志刷满。
  if ! prune_out=$(docker image prune -f 2>&1); then
    prune_rc=1
    n=0
    while IFS= read -r line; do
      n=$((n+1))
      if [ "$n" -gt 50 ]; then log "镜像清理失败：（输出超过 50 行，其余省略）"; break; fi
      log "镜像清理失败：$line"
    done <<< "$prune_out"
  fi
  if ! prune_out=$(docker builder prune -f 2>&1); then
    prune_rc=1
    n=0
    while IFS= read -r line; do
      n=$((n+1))
      if [ "$n" -gt 50 ]; then log "构建缓存清理失败：（输出超过 50 行，其余省略）"; break; fi
      log "构建缓存清理失败：$line"
    done <<< "$prune_out"
  fi
  after=$(disk_pct)
  [[ "${after:-}" =~ ^[0-9]+$ ]] || after=$used
  # 清理失败、或清理后仍超阈值都置 RC=1：后者意味着清理无效、磁盘仍将见底，
  # 属于需要人工介入的真实故障，不做降级（邮件侧已有冷却，不会刷屏）
  if [ "$prune_rc" -ne 0 ] || [ "$after" -ge "$DISK_MAX" ]; then
    RC=1
  fi
  # 清理动作每次都做，但告警邮件按冷却发送：磁盘长期高水位时否则每 2 分钟一封
  now=$(date +%s)
  last=$(cat "$DISK_ALERT_AT" 2>/dev/null || echo 0)
  if [ $((now - last)) -ge "$DISK_ALERT_COOLDOWN" ]; then
    echo "$now" > "$DISK_ALERT_AT"
    notify "[VoiceHub] 磁盘占用告警" "时间：$TS
分区：$DISK_MOUNT
占用：${used}% → 清理后 ${after}%（阈值 ${DISK_MAX}%）
已清理悬空镜像与构建缓存，请检查大文件与备份保留策略"
  else
    log "磁盘占用 ${used}% ≥ ${DISK_MAX}%（距上次告警不足 ${DISK_ALERT_COOLDOWN}s，不重复发送）"
  fi
fi

exit "$RC"
