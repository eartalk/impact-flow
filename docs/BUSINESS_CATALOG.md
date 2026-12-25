# 业务模块知识库

回归分析的业务归属来自本机的自动化接口项目 `../yqz-api-test`，不再只靠代码命名或 AI 自行猜测。

## 数据来源

生成脚本：`scripts/build-business-catalog.mjs`

输出：`apps/api/src/core/services/business-catalog.generated.ts`

它读取：

- `docs/pc/**/interfaces.md`、`docs/app/**/interfaces.md` 中的「接口用途 / service + method + path / 测试归属模块 / 测试文件」
- `tests/<模块>/` 目录，作为业务模块和 `pytest` 执行路径
- `test_cases/<模块>/**/*.yaml` 的 `name`，作为业务场景名称
- 接口文档「来源或触发入口」中的源码路径，用于把非 HTTP 改动归属到业务模块

重新生成：

```bash
pnpm catalog:build
# 或
node scripts/build-business-catalog.mjs --source ../yqz-api-test
```

生成文件会记录 `yqz-api-test` 的 git revision 和是否有未提交改动，便于追溯。

## 当前映射结果

- 20 个业务模块
- 495 条接口归属（`service + method + path → 模块 + 接口用途 + 测试文件`）
- 1314 个接口测试场景名
- 源码路径 → 业务模块的辅助映射

## 在分析中的使用

1. 目标有 HTTP entry point 时，按 `method + path` 匹配业务模块、接口用途和测试文件；
2. 目标没有 HTTP entry point 时，从 evidence/sourceSymbolKeys 提取源码路径，用接口文档中的来源路径匹配业务模块；
3. 匹配成功后，`RegressionTarget` 增加 `businessModules`、`businessApiMatches`、`automatedTestPaths`；
4. `businessDomain` / `businessScenario` 改用业务模块和接口用途，默认展示面向测试人员的语言；
5. 没有匹配到时不伪造模块，保留原技术结论，等待人工确认。

`GET /api/analyses/:id/test-plan`（以及 CI 的 `/api/ci/analyses/:id/test-plan`）会把命中的业务模块转换成：

```json
{
  "moduleCode": "project_sign",
  "moduleName": "工地签到",
  "testPath": "tests/project_sign",
  "testFiles": ["tests/project_sign/test_face_delete.py"],
  "apiEndpoints": ["POST /face/face/delete"],
  "scenarios": ["..."],
  "priority": "P1",
  "testCommand": "pytest tests/project_sign -q"
}
```

已有历史分析可用下面的命令回填业务归属（不改状态、反馈和基线）：

```bash
pnpm --filter @impact-flow/api build
pnpm --filter @impact-flow/api reenrich
```
