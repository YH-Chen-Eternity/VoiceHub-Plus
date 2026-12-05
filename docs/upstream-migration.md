# 上游迁移注意事项

本文描述把上游 VoiceHub 的版本变更合并进 VoiceHub-Plus 时的注意事项。上游与 Plus 已经分叉，合并方式与普通同步不同。

## 1. 合并基点

Plus 的历史由两条线组成：一条是上游提交，一条是 Plus 的手工移植提交。两条线修改了同一批文件，直接 `git merge` 会把大量并非真实语义冲突的文件标记为冲突，无法据此判断取舍。

推荐流程：

1. 选定“最接近的上游提交”作为基点，即与 Plus 当前代码事实同源的上游提交；
2. 对每个文件执行三方合并：`git merge-file <上游基点版本> <上游目标版本> <当前 Plus 版本>`，或以该基点重建临时分支后按文件取用；
3. 逐文件复核结果，Plus 独有功能保留，与上游重复或相似的功能取上游实现；
4. 合并完成后执行[回归命令](#回归命令)，并检查 `git grep -l '^<<<<<<< '` 为空。

不要使用 `git merge --abort` 丢弃已完成的合并进度，冲突标记必须在提交前清零。

## 2. 权限体系

上游已改为集中守卫表，Plus 的权限模型与其对齐后需注意：

- `server/utils/admin-permission-routes.ts` 是 `/api/admin/**` 准入的唯一权威实现。命中规则要求站点级 `priv:admin-console` 加规则内任一业务码；未登记的后台接口**默认拒绝**并记录日志。新增后台端点必须登记实际路径与 HTTP 方法，不得为解决 403 扩大整组通配规则。
- 规则语法：`p` 为相对 `/api/admin/` 的路径模式，`*` 匹配单段，`**` 匹配一段或多段，`:id` 仅匹配正整数；字面段更多的规则优先。`/api/admin/**` 之外的历史管理员接口登记在 `LEGACY_PERMISSION_ROUTE_RULES`。
- 权限码目录封闭：`app/utils/admin-permissions.ts` 的 `ADMIN_PERMISSION_CODES` 之外的码（含通配形态）在归一化时被丢弃。Plus 独有域码必须同时出现在目录与守卫表中。
- 角色模板键由 `ROLE_PERMISSION_TEMPLATES_DEFAULT` 的键决定（`ROLE_TEMPLATE_KEYS = Object.keys(ROLE_PERMISSION_TEMPLATES_DEFAULT)`）。Plus 的 `BROADCASTER`、`REVIEWER`、`CONTRIBUTOR` 已写入该默认模板，无需再迁移。
- 自定义角色键须匹配 `ROLE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,31}$/` 并出现在 `SystemSettings.rolePermissionTemplates` 中，`getRoleTemplateKeys()` 返回内置键与存储模板合法键的并集。角色键校验统一走 `isValidRoleKey()`，禁止硬编码可分配角色列表。
- 有效权限为角色模板与用户显式授权的并集，判定顺序为“显式拒绝 > 显式授予 > 角色模板”。前端用 `usePermissions().can(code)`，服务端用 `hasAdminPermission(user, code)`，禁止用 `role === 'ADMIN'` 或令牌数组 `includes` 代替功能权限。
- 合并后须运行 `pnpm test` 中的 `tests/server/admin-permission-routes.test.ts`，该测试校验守卫表与 `server/api/admin` 端点逐一对应。

## 3. 迁移文件

`app/drizzle/migrations/` 的 SQL、`meta/*_snapshot.json` 与 `meta/_journal.json` 必须由 drizzle-kit 生成：

```bash
pnpm db:generate:name <语义化名称>
```

禁止手写 SQL、手工创建 snapshot、手工编辑 journal。手写的迁移会导致 snapshot 格式与 drizzle-kit 版本不兼容，后续 `db:generate`、`db:check`、`db:migrate` 全部失败。迁移文件生成后不得手动改名，否则数据库中已执行的迁移记录无法匹配。

合并上游后先执行：

```bash
pnpm db:check
```

确认 journal 条目与快照链连续、无重复的 `prevId`。

## 4. 回归命令

```bash
pnpm test                    # 全量自动化测试
pnpm run typecheck:server    # 服务端类型检查（nuxt prepare + node scripts/typecheck-server.js）
git grep -l '^<<<<<<< '      # 必须无输出
```

权限、迁移相关改动还应运行 `tests/server/admin-feature-access.test.ts`、`tests/server/permission-policy.test.ts`、`tests/server/permission-refactor-regressions.test.ts`、`tests/server/system-settings-permissions.test.ts` 与 `tests/frontend/admin-feature-access.test.ts`。

## 5. 已知问题

**迁移快照链冲突（collision）**：合并迁移目录后可能出现两个快照共用同一 `prevId`，此时 `pnpm db:generate` 报 collision 并终止。处理方式：

1. 定位 `app/drizzle/migrations/meta/` 下重复 `prevId` 的快照，确认哪条迁移属于 Plus、哪条属于上游；
2. 以可生成的状态重建基线快照，再运行 `pnpm db:generate:name <name>` 让 drizzle-kit 重新生成整条链；
3. 复查 `meta/_journal.json` 条目顺序与 `pnpm db:check` 结果。

不得通过手写 SQL 或直接编辑 journal 绕过该错误。

**权限 403 回归**：合并后后台页面仍可显示但接口 403，说明该端点未在守卫表登记或缺少业务码。按[常见问题](faq.md)的 403 条目定位。

**Plus 域码丢失**：`ADMIN_PERMISSION_CODES` 被上游版本覆盖时，Plus 独有权限会在归一化阶段被静默丢弃，表现为授权保存成功但功能不可用。合并 `app/utils/admin-permissions.ts` 时逐个核对 Plus 域码。
