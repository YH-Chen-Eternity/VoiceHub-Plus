# VoiceHub-Plus — 非官方社区版（基于 laoshuikaixue/VoiceHub，GPL-3.0）
# Copyright (C) 2026 YH-Chen-Eternity  |  SPDX-License-Identifier: GPL-3.0-only
# 社区版新增文件；完整许可证见仓库根目录 LICENSE。

# 雷池 WAF 部署指南（SafeLine Community Edition）

本文说明如何在本机已有 Nginx 部署的前提下，加入**雷池社区版 WAF** 形成
「CDN → 雷池 → Nginx → 应用」的防护链路。所有步骤均已在本项目参考架构上
实测验证，适用于 2 核 4G 规格的服务器。

---

## 一、目标架构

```
访客 → [Cloudflare（可选，人机验证走 CF）] → 雷池 WAF（监听 80/443，终结 TLS）
     → 本机 Nginx（127.0.0.1:10080，纯 HTTP）→ rewriter(127.0.0.1:3001) → voicehub:3000
```

关键变化：

| 变化点 | 之前 | 之后 |
| --- | --- | --- |
| 80/443 占用 | Nginx | 雷池（tengine） |
| TLS 终结 | Nginx（挂 CF 源证书） | 雷池（挂同一份 CF 源证书） |
| Nginx 监听 | 80 / 443 | `127.0.0.1:10080`（主站）/ `127.0.0.1:10081`（跳转） |
| 雷池控制台 | — | `https://服务器IP:9443`，**建议仅经 SSH 隧道访问，勿放行公网** |

人机验证建议交给 Cloudflare 承担（Turnstile / Under Attack 模式），
雷池侧的「人机验证」站点开关保持关闭即可。

---

## 二、前置条件

- Docker ≥ 20.10.14、Docker Compose ≥ 2.0.0
- Nginx 正常运行且配置可备份（本仓库 `deploy/nginx/` 即参考配置）
- 内存余量 ≥ 2G（`free -h` 的 available），不足时先清理再装

## 三、步骤 1：端口腾挪（Nginx 80/443 → 10080/10081）

1. 备份整套 Nginx 配置：
   ```bash
   tar czf /root/nginx-backup-$(date +%Y%m%d).tar.gz -C / etc/nginx
   ```
2. 修改 `voicehub.conf`（可直接使用本目录模板）：
   - HTTP 跳转块：`listen 80;` → `listen 127.0.0.1:10081;`（删除 IPv6 listen）
   - 主站块：`listen 443 ssl http2;` → `listen 127.0.0.1:10080;`，并注释掉全部 `ssl_*` 指令
   - 共享 http 层配置 `00-zones.conf`、`00-media-cache.conf` 与 snippet
     `voicehub-proxy.conf` 一并放到对应目录（见步骤 8），否则 `nginx -t` 会因
     zone / 缓存区 / 变量未定义而失败
3. 生效并确认 80/443 已空出：
   ```bash
   nginx -t && systemctl reload nginx
   ss -tlnp | grep -E ':(80|443)\s'     # 应无输出
   ss -tlnp | grep 10080                 # 应看到 nginx
   ```

> 若雷池版本的安全策略禁止 `127.0.0.1` 作为上游（防 SSRF），让 Nginx 额外监听
> 一个内网地址（如 `192.0.2.10:10080`），雷池上游改用该内网地址。
> **该端口不得对公网放行。**

## 四、步骤 2：安装雷池

```bash
bash -c "$(curl -fsSLk https://waf-ce.chaitin.cn/release/latest/manager.sh)"
```

- 安装目录默认 `/data/safeline/`
- 管理员初始密码如未在输出中给出，执行：
  ```bash
  docker exec safeline-mgt resetadmin
  ```
- 控制台地址 `https://服务器IP:9443`。**不要**在云安全组放行 9443，
  用 SSH 隧道访问：
  ```bash
  ssh -p <SSH端口> -N -L 9443:127.0.0.1:9443 <用户>@<服务器IP>
  # 然后浏览器打开 https://127.0.0.1:9443
  ```
  注意：服务器 sshd 若设置过 `AllowTcpForwarding no`，需改为 `local`
  （只允许本地转发，不放宽远程转发）。

## 五、步骤 3：限制雷池资源（2核4G 必做）

编辑 `/data/safeline/docker-compose.yaml`，给三个关键服务加 `deploy.resources.limits`：

| 服务 | cpus | memory |
| --- | --- | --- |
| safeline-mgt | 1.0 | 950M |
| safeline-detector | 1.0 | 1G |
| safeline-tengine | 0.5 | 384M |

```yaml
    deploy:
      resources:
        limits:
          cpus: "1.0"
          memory: 950M
```

生效：

```bash
cd /data/safeline
docker compose config --quiet && docker compose up -d
docker stats --no-stream | grep safeline    # 确认限制已生效
```

三容器合计上限约 2.3G，为系统与其他进程留出 ≥1G 余量。

## 六、步骤 4：上传证书 + 添加防护站点

控制台 → 证书管理：上传原 Nginx 使用的 CF 源证书（pem + key）。

控制台 → 防护站点 → 添加：

| 项 | 值 |
| --- | --- |
| 域名 | `example.com`、`www.example.com` |
| 监听端口 | `80` + `443_ssl`（选择刚上传的证书） |
| 上游服务器 | `http://127.0.0.1:10080`（或内网地址，见步骤 1 注意） |
| 防护模式 | **先选「观察」**，确认无误报 1-2 天后再切「拦截」 |

保存后雷池 tengine 会自动绑定 80/443，网站入口恢复。

## 七、步骤 5：源 IP 获取方式（配错 = 防护失效）

控制台 → 全局配置 → 源 IP 获取方式：

| 场景 | 必须选择 |
| --- | --- |
| **Cloudflare 在雷池之前**（本项目默认） | 「从 X-Forwarded-For 中获取上一级代理的地址」（xff_first） |
| 用户直连雷池（无 CF） | 「从网络连接中获取」（socket）——**绝不能选 XFF**，否则可被伪造头绕过 |

## 八、步骤 6：Nginx 真实 IP 链路改造（必须）

插入雷池后，Nginx 看到的连接来源变成雷池回源地址。在
`cloudflare-real-ip.conf`（本仓库模板已含该段）追加：

```nginx
# 雷池回源地址（host 网络部署 = 宿主机内网 IP）
set_real_ip_from 192.0.2.10;   # 换成实际内网 IP
```

按实际接入方式在 `cloudflare-real-ip.conf` 中二选一（模板已含两种模式的注释）：

| 接入方式 | `real_ip_header` | 需信任的地址 |
| --- | --- | --- |
| 经 CDN 代理 | `CF-Connecting-IP` | CDN 官方 IP 段 + 雷池回源地址 |
| 直连 + 雷池回源 | `X-Forwarded-For` | 雷池回源地址 |

直连模式下务必开启 `real_ip_recursive on;`：雷池回源把真实客户端 IP 追加到 XFF，
从右往左取第一个非受信地址；客户端伪造的 XFF 位于真实 IP 之前，不会被取到。
改完 `nginx -t && systemctl reload nginx`，并验证访问日志里的 IP 是真实访客 IP。

## 九、步骤 7：HTTP 强制跳转 HTTPS（可选但建议）

前置代理终结 TLS 后，回源请求都是纯 HTTP，源站 Nginx 无法用 `$scheme` 判断访客
实际使用的是 http 还是 https。做法是让前置代理回源时写入协议头，源站据此跳转：

1. 在前置代理的站点自定义回源参数中增加（雷池：站点 → 自定义配置 / `custom_params`）：

   ```nginx
   proxy_set_header X-Forwarded-Proto $scheme;
   ```

   该头由前置代理覆盖写入，客户端伪造无效。

2. `voicehub.conf` 主站 server 已内置对应规则：

   ```nginx
   if ($http_x_forwarded_proto = "http") {
       return 301 https://$host$request_uri;
   }
   ```

   仅 `http` 跳转，`https` 不受影响，不会出现循环重定向；路径与查询串保留。

3. 验证：

   ```bash
   curl -sI http://example.com/                                  # 301 → https://example.com/
   curl -sI https://example.com/                                 # 200
   curl -sI -H 'X-Forwarded-Proto: http' https://example.com/    # 仍 200（伪造头无效）
   ```

> 若前置代理本身提供「强制 HTTPS」开关，直接开启即可，与本方案二选一；
> 两层同时开启也不冲突（前置代理先跳转，源站收不到 http 请求）。
> 未配置 `X-Forwarded-Proto` 时规则不触发，退化成「不跳转」，不影响可用性。

## 十、步骤 8：http 层共享配置与社区图片缓存

`00-zones.conf`、`00-media-cache.conf` 需与 `voicehub.conf` 一起放入
`/etc/nginx/conf.d/`（`00-` 前缀保证先加载，其中指令只能在 http 层出现）：

| 文件 | 作用 |
| --- | --- |
| `00-zones.conf` | audio-proxy 限流/并发 zone、`auth-token` Cookie 映射 |
| `00-media-cache.conf` | 社区公开图片缓存区 `vh_media` |
| `voicehub-proxy.conf`（存量文件，源在 `deploy/nginx/voicehub-proxy.conf`） | 统一回源头，放到 `/etc/nginx/snippets/` 供各处 `include` |

要点：

- 会话 Cookie 名含连字符（`auth-token`），Nginx 没有对应内置变量，
  用 `map $http_cookie $vh_auth_token` 提取。`voicehub.conf` 的音频代理
  防线 2 依赖该变量，**缺少 map 会导致所有音频代理请求被 403**。
- 公开图返回 `public immutable`，私有/鉴权图返回 `private no-store`；
  Nginx 尊重 `no-store`，因此私有响应不会进入共享缓存。
- 缓存目录需存在且可写：`mkdir -p /var/cache/nginx/vh-media`。
- `00-media-cache.conf` 的 `inactive=7d` 是未访问对象的清理周期，location 的
  `proxy_cache_valid 200 30d` 是响应有效期；长期无人访问的对象 7 天后被清理、
  再次访问需回源，属预期行为。
- 私有图的主防护是上游 `private no-store`（Nginx 尊重 `no-store`）。若上游缓存
  策略变更，务必同步复核 `proxy_no_cache`：当前为 `$http_authorization`；可选
  纵深防御是追加 `$vh_auth_token`，使带会话 Cookie 的请求一律不写缓存，但会
  让登录态下的公开图不参与缓存写入，启用前需同步线上并做回归。

## 十一、验证清单

```bash
# 1) 全链路
curl -sI https://example.com/ | head -3

# 2) 攻击识别（观察模式下只记录不拦截，看雷池攻击日志应有记录）
curl -s -o /dev/null -w '%{http_code}\n' "https://example.com/?id=1' and 1=1-- "

# 3) 真实 IP：雷池攻击日志里的源 IP 应是真实访客 IP，而非 CF 节点或 127.0.0.1

# 4) 资源余量
free -h && docker stats --no-stream | grep safeline

# 5) 暴露面：10080 / 10081 / 9443 公网均不可达，80/443 由雷池监听

# 6) HTTP 强制跳转（见步骤 7）
curl -sI http://example.com/ | grep -i '^location'

# 7) 共享 http 层配置已加载
nginx -T | grep -E 'keys_zone=vh_media|zone=vh_aproxy|map \$http_cookie'
```

## 十二、免费防护建议开关（人机验证除外）

| 防护项 | 建议 |
| --- | --- |
| 语义分析引擎、漏洞利用规则库（含低危规则） | 开 |
| CC 防护 / Bot 识别 | 开 |
| 扫描器检测（m_scanner） | 开 |
| 恶意 JA4 指纹情报、恶意 IP 准入 | 开（社区版自带） |
| 人机验证（challenge） | 关，由 Cloudflare 承担 |
| 响应检测（m_response） | 关（性能开销大，收益低） |
| HTML/JS 代码加密 | 关（会改写页面 JS，易破坏前端） |

## 十三、回滚

1. 还原 Nginx 备份包（步骤 1 生成），恢复 `listen 80/443` 与 `ssl_*` 配置
2. `cd /data/safeline && docker compose down`，雷池即交还 80/443
3. `docker compose reload nginx`（或 `systemctl reload nginx`）
4. 如需彻底移除：删除 `/data/safeline/` 目录即可，无残留

全程中断通常在 1 分钟以内。

## 十四、版本基线与安全快照（2026-11-19 更新）

**宿主 Nginx 最低版本：1.30.7**（或 mainline 1.31.9+）。低于此版本受 CVE-2026-123633（HTTP/2 UAF，CVSS 9.2）等一批缺陷影响；同一版本还修 CVE-2026-123007 / 123634 / 121810 / 113425。

升级要点：

```bash
sudo apt-get install -y --only-upgrade nginx=1.30.7-1~noble
sudo nginx -t
sudo systemctl restart nginx     # reload 不会替换运行中的二进制
```

雷池 tengine 层终结公网 80/443，宿主 nginx 只做回源。**两层分别打补丁**，改完源站不代表 WAF 层也修了。

**安全快照要求**：任何 nginx / 雷池配置变更后，打包 nginx 配置、两份 compose 与 `.env`，附 `sha256`，上传 COS `snapshots/<时间戳>/`：

```bash
TS=$(date +%Y%m%d-%H%M%S)
sudo tar -czf <备份目录>/safeline-precheck-$TS.tar.gz <nginx配置目录> <部署目录>/docker-compose.yml <部署目录>/.env <safeline目录>/docker-compose.yaml <safeline目录>/.env
sudo sha256sum <备份目录>/safeline-precheck-$TS.tar.gz | sudo tee <备份目录>/safeline-precheck-$TS.tar.gz.sha256
sudo coscmd -c <COS凭据配置> upload <备份目录>/safeline-precheck-$TS.tar.gz snapshots/$TS/safeline-precheck-$TS.tar.gz
sudo coscmd -c <COS凭据配置> upload <备份目录>/safeline-precheck-$TS.tar.gz.sha256 snapshots/$TS/safeline-precheck-$TS.tar.gz.sha256
```

> 上传 `snapshots/` 必须用 master 凭据；日常备份子账号只被授权写 `daily/*`、`monthly/*`。

## 十五、大 body 检测硬顶与 fail-closed 加固（2026-11-29）

### 15.1 现象：请求体超过 1 MiB 时 WAF 整条跳过

雷池的 tengine 把请求体送给语义引擎（detector）时有**固定 1 MiB 上限**。超过这个体积，不只是"超出部分不检测"——**整条请求的检测都会被跳过**（fail-open），连 URL 查询串和请求头里的注入也不再拦。

实测（`POST /api/sys/time`，payload 写在 body 末尾，Host 为已绑定域名）：

| body 总长 | 结果 | 说明 |
| --- | --- | --- |
| 1,048,503 B | 403 | 检测生效，SQLi 被拦 |
| 1,048,573 B | 403 | 边界前最后一批仍拦 |
| **1,048,579 B** | **401** | 越过 1 MiB，直穿到应用 |
| 1,200,000 B | 401 | 漏 |
| 2,097,027 B | 401 | 漏 |
| 10,485,787 B | 401 | 漏 |

**精确边界是 1,048,576 字节（1 MiB）**。更糟的是同一现象下 `?id=1' union select 1,2,3-- -`（query）和 `X-Probe: 1' union select …`（header）也一并漏放——因为 tengine 与 detector 之间在这条路径上失败即放行。

### 15.2 根因

- 站点配置里的 `t1k_body_size`（`sites-enabled/IF_<id>` 的 `location ^~ /` 内）控制送检上限，默认 `1024k`。
- **把它改成 `64m` 也没用**：实际硬顶仍钉在 1 MiB。`t1k_detect_body_size`、`t1k_buffer_size`、`client_body_buffer_size`、把 `t1k_*_timeout` 从 1s 放到 30s 都试过，边界不动。
- 雷池 **9.4.6 / 9.4.7 未修复**（2026-11-29 在 9.4.7 上复现）。
- 大 body 请求会被记一条 `mass_package` 规则命中（`risk_level=0`、`action=0`），即**只记账不拦**，容易在日志里误以为"有防护"。

### 15.3 修法：默认 fail-closed + 端点白名单 + 自愈

思路是把"漏放"变成"拒绝"：默认路径把入站 body 卡在 1 MiB，超了直接 413；确实需要传大文件的少数端点单独放行，靠应用层校验兜底。

要改三处（都在 `<safeline目录>/resources/nginx/` 下）：

1. `custom_params/backend_1` —— 在默认 `location ^~ /` 里追加 `client_max_body_size 1024k;`（模板见 `deploy/safeline/bigbody/custom_params.backend_1.example`）。
2. `sites-enabled/IF_<id>` —— 在 `location ^~ /` **之前**加 4 个 server 级 `location ^~`，各自给 `client_max_body_size`。用 `bigbody/apply-bigbody-whitelist.py` 自动插入（幂等）。
3. `nginx.conf` 的 http 级 `client_max_body_size` 从 `0` 改成不低于白名单最大值的数值（如 `64m`），否则外层先卡死。

白名单端点与上限（按各端点应用层自身上限 + multipart 开销定）：

| 端点 | WAF 放行 | 应用层上限 |
| --- | --- | --- |
| `POST /api/community/media` | `32m` | 30 MiB/张（另归一化到 3 MiB） |
| `POST /api/admin/media` | `3m` | 2 MiB |
| `POST /api/admin/backup/upload` | `128m` | 100 MiB |
| `POST /api/admin/backup/restore` | `128m` | 备份整包 |

> 这几个 location **不能** `include /etc/nginx/custom_params/backend_1`，否则 `client_max_body_size` 重复指令直接 `nginx: [emerg]`。把需要的三行（`proxy_ssl_server_name` / `proxy_ssl_name` / `X-Forwarded-Proto`）内联进去。

### 15.4 部署

```bash
# 1) 放自愈脚本与单元
sudo install -m 0755 deploy/safeline/bigbody/waf-bigbody-whitelist.sh /usr/local/sbin/voicehub-waf-bigbody-whitelist
sudo install -m 0755 deploy/safeline/bigbody/apply-bigbody-whitelist.py /data/safeline/backup-conf/apply-bigbody-whitelist.py
sudo install -m 0644 deploy/safeline/bigbody/waf-bigbody.service /etc/systemd/system/
sudo install -m 0644 deploy/safeline/bigbody/waf-bigbody.timer  /etc/systemd/system/

# 2) 默认路径 fail-closed
sudo cp /data/safeline/resources/nginx/custom_params/backend_1{,.bak-$(date +%Y%m%d)}
sudo sh -c 'printf "\nclient_max_body_size 1024k;\n" >> /data/safeline/resources/nginx/custom_params/backend_1'

# 3) 白名单 location + 校验 + reload
sudo python3 /data/safeline/backup-conf/apply-bigbody-whitelist.py
sudo docker exec safeline-tengine nginx -t && sudo docker exec safeline-tengine nginx -s reload

# 4) 自愈定时器
sudo systemctl daemon-reload && sudo systemctl enable --now voicehub-waf-bigbody.timer
```

`apply-bigbody-whitelist.py` 会打印 `already applied` 表示无需改动；`waf-bigbody-whitelist.sh` 只在内容真变了才 reload，`nginx -t` 不通过就保持旧配置并写 `logger -t waf-bigbody`。

### 15.5 为什么需要自愈

`sites-enabled/IF_<id>` 是**生成物**：后台点一次"保存"、或跑 `mgt-cli gen-tengine-website`，整个文件会被重写成厂商默认模板，加进去的 location 全部消失（实测 md5 变化、白名单归零）。`custom_params/` 不在生成范围内，所以永远把"默认路径"那半放在那里；白名单那半只能靠定时器补回。

部署后自测一次自愈链路：

```bash
sudo docker exec safeline-mgt /app/mgt-cli gen-tengine-website
sudo grep -c 'location ^~ /api/community/media' /data/safeline/resources/nginx/sites-enabled/IF_backend_1   # 应为 0
sudo systemctl start voicehub-waf-bigbody.service
sudo grep -c 'location ^~ /api/community/media' /data/safeline/resources/nginx/sites-enabled/IF_backend_1   # 应恢复 1
```

### 15.6 验证方式（换环境必做）

从**外部网络**发，别从服务器本机测——本机会同时触发 WAF 的攻击频率封禁和应用的脚本 UA 判定，看到的 403 与体积无关：

```bash
# 应 403（1 MiB 内，检测生效）
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<域名>/api/sys/time \
  -H 'User-Agent: Mozilla/5.0' -H 'Accept-Language: zh-CN' \
  --data-binary @<(head -c 500000 /dev/zero | tr '\0' A)

# 应 413（越过 1 MiB，fail-closed）
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<域名>/api/sys/time \
  -H 'User-Agent: Mozilla/5.0' -H 'Accept-Language: zh-CN' \
  --data-binary @<(head -c 2000000 /dev/zero | tr '\0' A)

# 应 401/403 等应用响应（白名单端点放行，不再 413）
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://<域名>/api/community/media \
  -H 'User-Agent: Mozilla/5.0' -H 'Accept-Language: zh-CN' \
  --data-binary @<(head -c 2000000 /dev/zero | tr '\0' A)
```

若将来版本修了 fail-open（`2 MB body` 里的 SQLi 变 403），可以整体回退：摘掉 `client_max_body_size 1024k`，只留白名单 location。

### 15.7 取舍说明

白名单端点内超过 1 MiB 的请求仍然不做语义检测，这是**已知且被接受的**：这些端点收的是图片/备份包，二进制内容做 SQLi/XSS 匹配意义有限，防护依赖「登录态 + 角色校验 + 文件类型/大小校验 + 上传后隔离」。因此**不要**把 `client_max_body_size` 放大到某个通用 location 上，那等于把整站重新打开。

## 十六、版本记录

当前基线 **9.4.7**（2026-11-23 发布）。升级改 `.env` 的 `IMAGE_TAG` 后 `docker compose pull && up -d`；`POSTGRES_IMAGE` 不要动，那是厂商配套版本。升级前务必打包 `resources/nginx`、两份 compose 与 `.env`，并做一次 `pg_dump`。

版本沿革：9.4.4 `7f311274` → 9.4.5 `b7a02800` → 9.4.6（修 9.4.5 的管理端证书回退与老旧内核启动异常）→ 9.4.7（修 9.4.6 引入的同名问题）。判版本别只看 `nginx -v`：tengine 恒报 `t1k 4.3.0`，要看 `safeline-mgt` 的 `build-metadata.json` 或 `/app/version`。

回滚：`IMAGE_TAG` 改回上一版后 `up -d`；schema 已迁移的，先用升级前 dump 恢复。
