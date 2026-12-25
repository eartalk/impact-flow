# CI 分析入口

Impact Flow 提供了一组不依赖浏览器 Cookie 的 CI 接口，使用 `X-CI-Token` 请求头鉴权。

## 服务器配置

在服务器 `.env` 中设置一个足够长的随机值，然后重新部署：

```env
CI_API_TOKEN=replace-with-a-long-random-token
```

未配置 `CI_API_TOKEN` 时，所有 `/api/ci/*` 接口返回 503，不会开放入口。

## 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/ci/projects/:id/inspect-and-analyze` | 触发一次巡检；有待检测变更时创建分析并返回任务 |
| POST | `/api/ci/projects/:id/range-analyses` | 对显式 `baseCommit` / `targetCommit` 创建区间分析，不推进项目生产基线 |
| GET | `/api/ci/analyses/:id` | 查询分析任务状态 |
| GET | `/api/ci/analyses/:id/report.md` | 获取 Markdown 格式的回归分析报告 |
| GET | `/api/ci/analyses/:id/test-plan` | 按业务模块返回受影响接口、场景和 `pytest` 测试命令 |

所有接口都要求请求头 `X-CI-Token: <CI_API_TOKEN>`。

## 流水线中使用

仓库中的 `scripts/ci-impact-check.mjs` 封装了完整的「巡检 → 等待分析 → 输出报告」流程：

```bash
export IMPACT_FLOW_URL=http://150.158.3.213
export IMPACT_FLOW_PROJECT_ID=<项目ID>
export IMPACT_FLOW_CI_TOKEN=<CI_API_TOKEN>
node scripts/ci-impact-check.mjs
```

如果要分析一个明确的提交区间（例如 PR 的 base/target），额外设置：

```bash
export IMPACT_FLOW_BASE_COMMIT=<base commit>
export IMPACT_FLOW_TARGET_COMMIT=<target commit>
node scripts/ci-impact-check.mjs
```

区间分析会尝试按 SHA fetch 缺失提交；提交不可达时分析任务会失败并返回 Git 错误信息。区间分析结果不会推进
项目的 `last_analyzed_commit` 生产基线，因此不会影响正常的定时巡检。

如果希望在分析完成后自动执行命中的业务模块接口测试：

```bash
export YQZ_API_TEST_DIR=/path/to/yqz-api-test
node scripts/ci-impact-check.mjs --run-tests
# 或设置 IMPACT_FLOW_RUN_TESTS=true
```

也可以直接用分析 ID 单独执行测试计划：

```bash
node scripts/run-business-tests.mjs <analysisId> --dry-run
node scripts/run-business-tests.mjs <analysisId>
```

脚本调用 `/api/ci/analyses/:id/test-plan`，在 `YQZ_API_TEST_DIR` 下按模块执行
`pytest tests/<module> -q`；默认使用项目 `.venv/bin/python`，也可以设置 `YQZ_PYTHON`。

可以在 GitHub Actions 中把报告写入 Job Summary。`.github/workflows/impact-analysis.yml` 提供了一个
`workflow_dispatch` 示例，需要在仓库 Secrets 中配置：

- `IMPACT_FLOW_URL`
- `IMPACT_FLOW_CI_TOKEN`

这个入口既可以在合并后的发布分支/部署流水线中触发整次版本分析，也可以通过显式 base/target commit
对 PR 区间做回归分析。
