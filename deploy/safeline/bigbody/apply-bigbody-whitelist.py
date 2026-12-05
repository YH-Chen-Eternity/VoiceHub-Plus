#!/usr/bin/env python3
# VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
# Copyright (C) 2026 YH-Chen-Eternity  |  SPDX-License-Identifier: GPL-3.0-only
# 社区版新增文件；完整许可证见仓库根目录 LICENSE。
"""为雷池站点配置补齐大 body 白名单 location（幂等）。

背景见 deploy/safeline/README.md 第十五章：雷池语义引擎送检请求体有 1 MiB 硬顶，
超出部分不检测且整条请求跳检（fail-open）。因此默认路径收紧到 1 MiB（413 fail-closed），
只对确需大 body 的端点单独放行。

用法：
    SAFELINE_DIR=/data/safeline SAFELINE_SITE=IF_backend_1 \
        python3 apply-bigbody-whitelist.py
改完需在 tengine 容器内 nginx -t 通过后 reload。
"""

import os
import sys

SAFELINE_DIR = os.environ.get("SAFELINE_DIR", "/data/safeline")
SITE = os.environ.get("SAFELINE_SITE", "IF_backend_1")
CONF = os.path.join(SAFELINE_DIR, "resources/nginx/sites-enabled", SITE)

# 端点 -> 入站上限。上限按「应用层自身校验值 + multipart 开销」定，不要随手放大。
ENDPOINTS = [
    ("/api/admin/media", "3m"),           # 后台媒体上传：应用侧 2 MiB 上限
    ("/api/admin/backup/restore", "128m"),  # 备份恢复：整包 JSON
    ("/api/community/media", "32m"),      # 社区图片：应用侧 30 MiB 上限
    ("/api/admin/backup/upload", "128m"),  # 备份上传：应用侧 100 MiB 上限
]

ANCHOR = "    # bigbody:"
MARK = "# bigbody: 例外端点。雷池语义引擎送检请求体硬顶 1 MiB，超出即整条请求跳检，\n" \
       "# 故默认路径 client_max_body_size 1024k 直接 413（fail-closed）；下列端点确需大 body，\n" \
       "# 单独放行并由应用层「登录态 + 角色 + 文件类型/大小校验」兜底。\n"


def block(path, size):
    return f"""    location ^~ {path} {{
        client_max_body_size {size};
        proxy_pass http://backend_1;
        include proxy_params;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_ssl_server_name on;
        proxy_ssl_name $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Accept-Encoding "";
    }}
"""


def main():
    if not os.path.exists(CONF):
        print(f"skip: {CONF} 不存在（站点未生成？）")
        return 0
    src = open(CONF, encoding="utf-8").read()
    if "location ^~ " + ENDPOINTS[0][0] in src:
        print("already applied")
        return 0

    missing = [p for p, _ in ENDPOINTS if f"location ^~ {p} " not in src]
    add = "".join(block(p, s) for p, s in ENDPOINTS if p in missing)

    if ANCHOR in src:
        src = src.replace(ANCHOR, add + ANCHOR, 1)
    else:
        # 兜底：插在默认 location 之前
        marker = "    location ^~ / {"
        idx = src.find(marker)
        if idx < 0:
            print("fail: 找不到插入点，配置结构已变，请人工检查")
            return 1
        src = src[:idx] + MARK + add + src[idx:]

    open(CONF, "w", encoding="utf-8").write(src)
    print("applied: " + ("、".join(missing) if missing else "(nothing)"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
