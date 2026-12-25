# Impact Flow

Git 生产版本变更影响分析平台的 MVP 框架。

当前打通的最小链路：

```text
后台每 5 分钟巡检 Codeup 生产分支
→ 发现远程提交变化并标记新推送
→ 用户点击开始检测
→ 分析任务立即入队并在后台执行
→ 生成 Commit、文件级 Diff 和变更影响评估
→ 通过 TypeScript AST 将变更行映射到类、方法、函数与类型
→ 反向追踪最多 3 层项目内、包依赖和跨仓库 HTTP 路由调用链
→ 保存风险等级、影响模块、Symbol、调用链、回归建议与文件明细
```

## 目录

```text
apps/api           NestJS API
apps/web           Vue 3 + Element Plus 控制台
packages/contracts 前后端共享契约
var/repositories   Git 仓库缓存（运行后生成，不提交）
```

后端采用轻量端口/适配器结构。项目仓储、分析仓储和 Git 能力均通过接口注入，数据统一持久化到 MySQL。

## 本地启动

要求 Node.js 20+、pnpm 10+、Git。

```bash
pnpm install
pnpm dev
```

- Web: http://localhost:5173
- API: http://localhost:3012/api
- 健康检查: http://localhost:3012/api/health

## 环境变量

复制 `.env.example` 为 `.env`，按需修改：

```env
API_PORT=3012
WEB_ORIGIN=http://localhost:5173
VITE_API_TARGET=http://localhost:3012
VITE_HOST=0.0.0.0
REPOSITORY_CACHE_DIR=E:/AI/impact-flow/var/repositories
AI_CONFIG_ENCRYPTION_KEY=replace-with-a-stable-private-secret
DATABASE_HOST=127.0.0.1
DATABASE_PORT=3306
DATABASE_NAME=impact_flow
DATABASE_USER=root
DATABASE_PASSWORD_BASE64=base64-encoded-admin-password
```

`.env` 已加入 `.gitignore`。服务器部署时也可以改用密码文件：

```env
DATABASE_PASSWORD_FILE=/run/secrets/mysql-root-password
```

数据库初始化脚本为 `database/impact_flow_schema.sql`。已有数据库按序执行迁移脚本。迁移 024 切换为最终的回归智能分析模型；迁移 025 增加用户对回归目标的确认反馈；迁移 026 删除废弃的邀请、发布壳表和系统内自动化绑定/执行模型。接口自动化测试只在回归计划中提供执行建议，不在系统内维护、绑定或执行测试用例。迁移 027 移除多工作空间能力（含工作空间成员与角色）。

增量脚本需要按序号手工执行，且**必须显式指定连接字符集**，否则中文表名注释与列注释会被写成乱码（Windows 下 mysql 客户端默认不是 utf8mb4）：

```bash
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/015_merge_pending_notification_delivery.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/016_add_workspace_automation_policy.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/017_add_workspace_management.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/018_add_analysis_cancelled_status.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/020_add_analysis_worker_reliability.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/021_add_analysis_task_progress.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/024_add_regression_intelligence.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/025_add_regression_feedback.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/026_remove_obsolete_automation_and_release.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/027_remove_workspace_feature.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/028_add_user_role.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/029_add_analysis_range_mode.sql
mysql -h127.0.0.1 -uroot --default-character-set=utf8mb4 < database/030_add_project_skip_remaining.sql
```

也可以使用读取项目 `.env` 且不会在命令行暴露密码的迁移命令：

```bash
pnpm --filter @impact-flow/api migrate 020_add_analysis_worker_reliability.sql
pnpm --filter @impact-flow/api migrate 021_add_analysis_task_progress.sql
pnpm --filter @impact-flow/api migrate 024_add_regression_intelligence.sql
pnpm --filter @impact-flow/api migrate 025_add_regression_feedback.sql
pnpm --filter @impact-flow/api migrate 026_remove_obsolete_automation_and_release.sql
pnpm --filter @impact-flow/api migrate 027_remove_workspace_feature.sql
pnpm --filter @impact-flow/api migrate 028_add_user_role.sql
pnpm --filter @impact-flow/api migrate 029_add_analysis_range_mode.sql
pnpm --filter @impact-flow/api migrate 030_add_project_skip_remaining.sql
```

迁移 027 移除多工作空间能力：删除 `workspace`、`workspace_member`、`workspace_automation_policy` 表以及各业务表的 `workspace_id` 列；自动化策略与待检测通知配置收敛为全局配置。执行该迁移前请先备份数据库。

首次打开页面会进入系统初始化，创建首位管理员账号；初始化完成后，登录页仅支持已有账号登录。登录会话保存在 HttpOnly Cookie 中。项目、AI 配置、通知配置、自动化策略与日志均为全局数据，不再按工作空间隔离。

全局角色（`user_account.role`）分为 `ADMIN` 和 `MEMBER`：`ADMIN` 可以维护 AI 配置、通知配置、自动化策略、项目增删改并查看审计日志；`MEMBER` 可以查看分析、触发巡检/分析与提交回归反馈。迁移 028 会把 `admin` 设为 `ADMIN`，其他现有账号默认为 `MEMBER`。

公开部署时应在反向代理或网关层对 `POST /api/auth/login` 配置请求频率限制；当前应用层负责输入校验、密码哈希和同源校验，不内置验证码服务。

私有 Codeup 仓库需要保证运行 API 的系统账号拥有对应 SSH Key，且首次连接所需的主机指纹已经加入 `known_hosts`。

## 当前 API

```text
GET  /api/health
GET  /api/auth/bootstrap-status
POST /api/auth/bootstrap
POST /api/auth/login
POST /api/auth/logout
GET  /api/auth/me
GET  /api/audit-logs
GET  /api/projects
POST /api/projects
PATCH /api/projects/:id
DELETE /api/projects/:id
POST /api/projects/:id/detect-version
POST /api/projects/:id/test-connection
POST /api/projects/:id/inspect-version
POST /api/projects/inspect-all
GET  /api/projects/inspection-logs
GET  /api/analyses
GET  /api/analyses/logs
GET  /api/analyses/:id
POST /api/analyses
POST /api/analyses/:id/rerun
GET  /api/ai-configs
POST /api/ai-configs
PATCH /api/ai-configs/:id
DELETE /api/ai-configs/:id
POST /api/ai-configs/:id/test
GET  /api/pending-notification-config
PATCH /api/pending-notification-config
POST /api/pending-notification-config/test
GET  /api/pending-notification-config/logs
GET  /api/automation-config
PATCH /api/automation-config
GET  /api/quality-report?days=30
POST /api/ci/projects/:id/inspect-and-analyze
POST /api/ci/projects/:id/range-analyses
GET  /api/ci/analyses/:id
GET  /api/ci/analyses/:id/report.md
```

首次分析使用生产分支当前提交的第一父提交作为基线；之后使用项目上一次成功分析的目标 Commit 作为基线。只有 Git Diff 成功后才推进基线，失败任务不会影响下一次分析。

Symbol 分析支持 TypeScript、TSX 与 Vue SFC，能够识别 NestJS `@Controller` 配合 `@Get`、`@Post`、`@Put`、`@Patch`、`@Delete`、`@Head`、`@Options`、`@All` 声明的服务端路由，并将其与其他仓库中的 `fetch`、axios 及 `axios.create()` 实例调用关联。HTTP 路径中的模板表达式和 `:id` 参数会按动态路径段匹配；存在多个相同候选路由时会跳过关联，避免产生不确定的误报。

AI 是回归分析流水线中的可选增强器，不再单独创建任务。可在“AI 配置”页维护 OpenAI Chat Completions 或 Anthropic Messages 兼容接口并选择默认配置。模型只接收冻结后的仓库版本、语义变更、Symbol 调用链和受控 Git Diff 证据；环境文件、证书、锁文件、构建产物和疑似密钥值会被过滤或脱敏。未配置或调用失败时，系统仍会完成静态回归分析。

基础配置中的“待检测通知”支持启停和钉钉群机器人 Webhook。巡检按生产分支第一父链统计待检测合并，发现新的待检测合并后发送通知，并通过项目与目标 Commit 去重；发送失败不会影响巡检结果，下次巡检会继续重试。Webhook 使用与 AI API Key 相同的加密材料保存，接口只返回掩码。

## 分析任务 Worker

变更分析由数据库持久化队列驱动。Worker 使用 `FOR UPDATE SKIP LOCKED` 原子抢占到期任务，因此多个 API 实例可以并行运行且不会重复领取同一任务。任务租约超过执行超时时间后可被重新抢占；单次失败按指数退避重新进入 `READY`，默认执行 3 次后转为最终 `FAILED`。完成写入会校验 `worker_id`，已经超时的迟到结果不能覆盖新一轮任务状态或推进项目分析基线。

每次通知投递都会写入 `pending_notification_delivery`（成功与失败都记录），包含渠道、第几次尝试、失败错误码与原因。该表同时承担去重职责：`delivered_commit` 是只在投递成功时才写入 `<target_commit>` 的生成列，配合唯一键 `(project_id, delivered_commit)` 借助 MySQL「NULL 不参与唯一性比较」的特性，实现同一服务同一提交最多成功通知一次，而失败的尝试可以持续追加。失败原因取自钉钉返回的 `errcode`/`errmsg`，网络异常与非法地址分别归类为 `NETWORK`、`INVALID_WEBHOOK`。

前端“日志管理”统一展示回归分析与消息推送日志，支持按服务与结果筛选、分页与刷新。对应接口为 `GET /api/analyses/logs`（`type=CHANGE_ANALYSIS`）和 `GET /api/pending-notification-config/logs`。

基础配置中的自动化流程提供两个全局策略：自动巡检默认开启，巡检后的自动回归分析默认关闭。AI 若已配置会在同一次分析中自动增强结果，手动巡检和手动分析不受自动化开关影响。

## 验证

```bash
pnpm typecheck
pnpm test
pnpm build
```

## 回归预检与跳过

点击「回归分析」时，前端先调用 `POST /api/projects/:id/triage`。后端只读取 Git Diff 并按
`ChangeRelevancePolicy` 分类文件，不调用 AI；返回 `required / review / not_required`、业务/技术/忽略文件数量
以及可能受影响的业务模块。

- `required`：存在运行时业务文件变更，建议回归分析；
- `review`：只涉及技术验证或需要人工确认的文件，由用户决定是否分析；
- `not_required`：只涉及文档或不影响运行的文件，建议跳过；
- 弹窗中始终可以选「仍然分析」或「跳过」，因此用户保留最终决定权。
- 跳过时可选择连续跳过 N 次（1-20）；当前版本消耗第 1 次，`project.skip_remaining` 保存剩余次数，
  后续新版本在预检/自动巡检中自动跳过，配额用完后再恢复人工确认。相关接口：
  `POST /api/projects/:id/skip`，请求体 `{ "count": 3 }`。

## 下一阶段

1. 增加巡检失败通知与通知投递日志。
2. 扩展 RPC、消息队列级跨仓库调用链和动态调用识别。
3. 增加 AI 分析提示词模板、项目级开关和调用成本统计。
4. 将应用内后台队列升级为独立 Worker，支持并发限制与任务重试。
