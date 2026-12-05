#!/bin/bash
# VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
# Copyright (C) 2026 YH-Chen-Eternity  |  SPDX-License-Identifier: GPL-3.0-only
# 社区版新增文件；完整许可证见仓库根目录 LICENSE。
# ---------------------------------------------------------------------------
# 大 body 白名单自愈（systemd timer 每 5 分钟调用，见 README 第十五章）
#
# 为什么需要它：雷池后台保存站点配置、或执行 mgt-cli gen-tengine-website 时，
# 会整体重写 sites-enabled/IF_<id>，把加在里面的 server 级 location 白名单冲掉。
# custom_params/ 目录不会被重写，是唯一稳定落点；本脚本负责把被冲掉的部分补回来，
# 并且只在内容确实变化时 reload，避免无谓抖动。
#
# 幂等；nginx -t 不通过时保持旧配置并记录日志，不会把线上搞瘫。
# ---------------------------------------------------------------------------
set -u

SAFELINE_DIR=${SAFELINE_DIR:-/data/safeline}
SITE=${SAFELINE_SITE:-IF_backend_1}
TENGINE=${SAFELINE_TENGINE:-safeline-tengine}
NGINX_DIR="$SAFELINE_DIR/resources/nginx"
SITE_CONF="$NGINX_DIR/sites-enabled/$SITE"
CUSTOM="$NGINX_DIR/custom_params/backend_1"
APPLY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/apply-bigbody-whitelist.py"
LOG_TAG=waf-bigbody

[ -f "$SITE_CONF" ] || exit 0

changed=0

if ! grep -q 'location ^~ /api/admin/media' "$SITE_CONF"; then
  if python3 "$APPLY" >/dev/null 2>&1; then
    changed=1
  else
    logger -t "$LOG_TAG" "apply-bigbody-whitelist.py 执行失败，配置未变"
    exit 1
  fi
fi

if [ -f "$CUSTOM" ] && ! grep -q 'client_max_body_size 1024k' "$CUSTOM"; then
  printf '\nclient_max_body_size 1024k;\n' >> "$CUSTOM"
  changed=1
fi

[ "$changed" = 1 ] || exit 0

TEST_LOG=$(mktemp)
if docker exec "$TENGINE" nginx -t >"$TEST_LOG" 2>&1; then
  docker exec "$TENGINE" nginx -s reload >/dev/null 2>&1 \
    && logger -t "$LOG_TAG" "whitelist re-applied + reloaded"
else
  logger -t "$LOG_TAG" "nginx -t FAILED, keep old config: $(tail -2 "$TEST_LOG" | tr '\n' ' ')"
  rm -f "$TEST_LOG"
  exit 1
fi
rm -f "$TEST_LOG"
