#!/usr/bin/env node
/**
 * 根据 Impact Flow 的 module test-plan 执行 yqz-api-test 的 pytest 模块。
 *
 * 用法：
 *   node scripts/run-business-tests.mjs <analysisId>
 *   node scripts/run-business-tests.mjs <analysisId> --dry-run
 *
 * 环境变量：
 *   IMPACT_FLOW_URL / IMPACT_FLOW_CI_TOKEN   CI API 地址和令牌（默认 http://127.0.0.1:3012）
 *   YQZ_API_TEST_DIR                         默认 ../yqz-api-test
 *   YQZ_PYTHON                               默认 <YQZ_API_TEST_DIR>/.venv/bin/python，不存在时 python3
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const analysisId = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
if (!analysisId) {
  console.error('Usage: node scripts/run-business-tests.mjs <analysisId> [--dry-run]');
  process.exit(2);
}
const token = process.env.IMPACT_FLOW_CI_TOKEN?.trim();
const baseUrl = (process.env.IMPACT_FLOW_URL ?? 'http://127.0.0.1:3012').trim().replace(/\/+$/, '');
if (!token) {
  console.error('缺少 IMPACT_FLOW_CI_TOKEN');
  process.exit(2);
}
const testDir = resolve(process.env.YQZ_API_TEST_DIR ?? resolve(import.meta.dirname, '..', '..', 'yqz-api-test'));
if (!existsSync(testDir)) {
  console.error(`找不到自动化接口项目：${testDir}`);
  process.exit(2);
}
const virtualPython = resolve(testDir, '.venv', 'bin', 'python');
const python = process.env.YQZ_PYTHON || (existsSync(virtualPython) ? virtualPython : 'python3');

const response = await fetch(
  `${baseUrl}/api/ci/analyses/${encodeURIComponent(analysisId)}/test-plan`,
  { headers: { 'x-ci-token': token } },
);
if (!response.ok) {
  console.error(`获取 test-plan 失败：HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  process.exit(1);
}
const plan = await response.json();
if (!plan.modules?.length) {
  console.log('[Impact Flow] 没有命中业务模块，不执行接口自动化测试。');
  process.exit(0);
}

let failed = false;
for (const module of plan.modules) {
  const args = ['-m', 'pytest', module.testPath, '-q'];
  console.log(`\n[Impact Flow] ${module.moduleName} (${module.moduleCode}, ${module.priority})`);
  console.log(`[Impact Flow] ${python} ${args.join(' ')}`);
  if (dryRun) continue;
  const code = await new Promise((resolveCode) => {
    const child = spawn(python, args, { cwd: testDir, stdio: 'inherit', env: process.env });
    child.on('error', (error) => {
      console.error(`无法启动 pytest：${error.message}`);
      resolveCode(1);
    });
    child.on('close', (exitCode) => resolveCode(exitCode ?? 1));
  });
  if (code !== 0) failed = true;
}

if (dryRun) {
  console.log('\n[Impact Flow] dry-run 完成，未执行测试。');
} else if (failed) {
  console.error('\n[Impact Flow] 至少一个业务模块的接口测试失败。');
  process.exitCode = 1;
} else {
  console.log('\n[Impact Flow] 所有命中业务模块的接口测试通过。');
}
