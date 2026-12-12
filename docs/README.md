# VoiceHub-Plus 文档索引

本目录收录 VoiceHub-Plus 的部署、迁移、维护与常见问题文档。文档中的部署目录统一写作 `/srv/voicehub`，访问地址统一写作 `https://example.edu`，替换为实际值后再执行。

| 文档 | 内容 |
| --- | --- |
| [项目结构](project-structure.md) | 仓库顶层目录树，以及 `app/`、`server/`、`docs/` 等目录的职责。 |
| [首次部署](deployment-first-time.md) | 环境准备、配置、品牌素材注入、镜像构建与传输、数据库迁移、首启验收。 |
| [上游迁移](upstream-migration.md) | 从上游 VoiceHub 版本合并到 Plus 的分支基点、权限体系与迁移文件注意事项。 |
| [维护指南](maintenance.md) | 备份与恢复、镜像回滚、存储清理、审计日志导出、日志查看与升级流程。 |
| [常见问题](faq.md) | 遥测开关、品牌素材缺失、403、迁移快照冲突、pnpm 配置、Redis 降级与媒体文件排查。 |

日常开发命令见 `package.json` 的 `scripts` 字段，构建与部署脚本见 `scripts/` 目录。相对上游的定制改动说明见仓库根目录的 [`CUSTOM_CHANGES.md`](../CUSTOM_CHANGES.md)，README 的「部署指南」与「项目结构」小节链接到本目录的对应文档。
