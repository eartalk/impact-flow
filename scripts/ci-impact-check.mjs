#!/usr/bin/env node
/**
 * CI / 发布流水线入口。
 *
 * 环境变量：
 *   IMPACT_FLOW_URL       服务地址，例如 http://150.158.3.213
 *   IMPACT_FLOW_PROJECT_ID 项目 ID（Impact Flow 页面中的服务）
 *   IMPACT_FLOW_CI_TOKEN 与服务器 .env 的 CI_API_TOKEN 一致
 *   IMPACT_FLOW_WAIT_SECONDS 可选，等待分析完成的最长秒数（默认 600）
 *   IMPACT_FLOW_BASE_COMMIT / IMPACT_FLOW_TARGET_COMMIT 可选；两者都设置时
 *     做显式区间分析（例如 PR），不推进项目的生产基线
 *   IMPACT_FLOW_RUN_TESTS=true（或 --run-tests）时，报告输出后按 test-plan 执行对应模块的 pytest
 *
 * 执行内容：触发巡检 → 有待检测变更则创建分析 → 轮询 → 输出 Markdown 报告。
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const baseUrl = (process.env.IMPACT_FLOW_URL ?? 'http://127.0.0.1:3012')
  .trim()
  .replace(/\/+$/, '');
const projectId = process.env.IMPACT_FLOW_PROJECT_ID?.trim();
const token = process.env.IMPACT_FLOW_CI_TOKEN?.trim();
const waitSeconds = Number(process.env.IMPACT_FLOW_WAIT_SECONDS ?? 600);
const baseCommit = process.env.IMPACT_FLOW_BASE_COMMIT?.trim();
const targetCommit = process.env.IMPACT_FLOW_TARGET_COMMIT?.trim();

if (!projectId || !token) {
  console.error('缺少 IMPACT_FLOW_PROJECT_ID 或 IMPACT_FLOW_CI_TOKEN');
  process.exit(2);
}

const headers = { 'x-ci-token': token, 'Content-Type': 'application/json' };

async function request(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: { ...headers, ...init.headers },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`${init.method ?? 'GET'} ${path} 失败：HTTP ${response.status} ${body.slice(0, 300)}`);
  }
  return response;
}

let trigger;
if (baseCommit && targetCommit) {
  trigger = await request(
    `/api/ci/projects/${encodeURIComponent(projectId)}/range-analyses`,
    {
      method: 'POST',
      body: JSON.stringify({ baseCommit, targetCommit }),
    },
  ).then((response) => response.json());
} else {
  trigger = await request(
    `/api/ci/projects/${encodeURIComponent(projectId)}/inspect-and-analyze`,
    { method: 'POST' },
  ).then((response) => response.json());
}

if (!trigger.analysis) {
  console.log(`[Impact Flow] ${trigger.message ?? '没有可分析的变更'}（项目：${trigger.project?.name ?? projectId}）`);
  process.exit(trigger.project?.checkStatus === 'FAILED' ? 1 : 0);
}

let task = trigger.analysis;
const deadline = Date.now() + Math.max(waitSeconds, 10) * 1000;
const terminal = new Set(['SUCCESS', 'FAILED', 'NO_CHANGES', 'CANCELLED']);
while (!terminal.has(task.status) && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  task = await request(`/api/ci/analyses/${encodeURIComponent(task.id)}`).then((response) => response.json());
}

console.log(
  `[Impact Flow] 分析 ${task.id} 状态：${task.status}` +
    (task.riskLevel ? `，风险：${task.riskLevel}` : ''),
);

const report = await request(
  `/api/ci/analyses/${encodeURIComponent(task.id)}/report.md`,
).then((response) => response.text());
console.log(report);

if (task.status === 'FAILED') process.exitCode = 1;
if (!terminal.has(task.status)) {
  console.error(`等待分析超时（${waitSeconds}s），请稍后在 Impact Flow 页面查看。`);
  process.exitCode = 1;
}

if (process.env.IMPACT_FLOW_RUN_TESTS === 'true' || process.argv.includes('--run-tests')) {
  if (task.status !== 'SUCCESS') {
    console.error('[Impact Flow] 分析未成功，不执行自动化接口测试。');
    process.exitCode = 1;
  } else {
    const runner = fileURLToPath(new URL('./run-business-tests.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [runner, task.id], {
      stdio: 'inherit',
      env: process.env,
    });
    if (result.status !== 0) process.exitCode = 1;
  }
}
