# 需求文档源

Impact Flow 在每次 AI 分析前，会从同步后的需求文档中检索相关片段，作为业务分析依据。

## 钉钉文档接入

- MCP 地址：`https://mcp-gw.dingtalk.com/oauth/server/doc`
- 已使用钉钉 OAuth 2.0 授权；Access Token / Refresh Token / PKCE verifier / client information 均加密存储在 `requirement_source`。
- 钉钉文档与 AI 表格是不同 MCP 服务，不要共用地址。
- 系统自动刷新 Access Token；token 被撤销或刷新失败时 `requirement_source.status` 变为 `NEEDS_REAUTH`，页面显示错误。

生产环境当前使用 Codex 授权产生的钉钉 OAuth 凭据完成连接。由于钉钉只允许 loopback 地址走 HTTP OAuth 回调，若以后要完全独立于 Codex 重新授权，需要为服务器配置 HTTPS 域名。

## 数据表

- `requirement_source`：来源、OAuth 状态、同步状态和进度。
- `requirement_document`：`source_id + external_id` 唯一，保存钉钉文档标题、链接、Markdown 正文、内容 hash 与节点元数据。

## 管理员接口

- `GET /api/requirement-sources`：来源状态、文档数量、同步进度。
- `POST /api/requirement-sources/dingtalk/sync`：异步启动需求同步，立即返回；默认同步「产品设计」文件夹。
- `POST /api/requirement-sources/dingtalk/tools/call`：只允许查询类钉钉工具的受控调用。
- `POST /api/requirement-sources/dingtalk/connect`：发起 OAuth 授权。

前端「需求文档」页面可查看连接状态、159 篇文档、同步进度，并手动点击「同步需求文档」。自动巡检每隔 24 小时检查一次，发现索引过期时在后台重新同步。

## 分析时检索

`RequirementSourcesService.retrieveRequirementContext` 会使用：

- 命中的业务模块名称
- 提交说明
- 变更文件名

从同步的文档中选出最多 3 篇最相关文档，返回标题、链接和片段，保存在分析上下文的 `analysisContext.requirements`。AI prompt 会收到 `requirementContext`，并要求输出“需求依据：文档标题｜原文要点”。报告和前端回归分析面板会展示「本次匹配的需求依据」。

未匹配到需求时，AI 必须显示「未匹配到需求文档」，不得编造需求。
