#!/usr/bin/env node
/**
 * 用最新业务模块知识库回填历史分析任务，让旧结果也显示 业务模块/接口/自动化测试。
 *
 * 只更新 regression_plan 与 regression_suggestions 两个 JSON 列，不改变状态、反馈、
 * 基线或原始技术证据。可重复执行。
 *
 * 用法：pnpm --filter @impact-flow/api build && node apps/api/scripts/re-enrich-regression-plans.mjs
 */

import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';

const require = createRequire(import.meta.url);
const { enrichRegressionPlan } = require('../dist/core/services/business-catalog.js');
const root = resolve(import.meta.dirname, '../../..');
const env = await readEnvironment(resolve(root, '.env'));
let password = env.DATABASE_PASSWORD ?? '';
if (env.DATABASE_PASSWORD_BASE64) {
  password = Buffer.from(env.DATABASE_PASSWORD_BASE64, 'base64').toString('utf8').trim();
}
const connection = await mysql.createConnection({
  host: env.DATABASE_HOST ?? '127.0.0.1',
  port: Number(env.DATABASE_PORT ?? 3306),
  user: env.DATABASE_USER ?? 'root',
  password,
  database: env.DATABASE_NAME ?? 'impact_flow',
  charset: 'utf8mb4',
});

let changed = 0;
let taskCount = 0;
let targetCount = 0;
let moduleTargetCount = 0;

try {
  const [rows] = await connection.query(
    'SELECT id, regression_plan, regression_suggestions FROM analysis_task WHERE regression_plan IS NOT NULL',
  );
  for (const row of rows) {
    const plan = typeof row.regression_plan === 'string'
      ? JSON.parse(row.regression_plan)
      : row.regression_plan;
    const enriched = enrichRegressionPlan(plan);
    const before = JSON.stringify(plan);
    const after = JSON.stringify(enriched);
    taskCount += 1;
    targetCount += enriched.targets?.length ?? 0;
    moduleTargetCount += (enriched.targets ?? []).filter((target) => target.businessModules?.length).length;
    if (before === after) continue;
    await connection.execute(
      'UPDATE analysis_task SET regression_plan = ?, regression_suggestions = ? WHERE id = ?',
      [JSON.stringify(enriched), JSON.stringify(enriched.targets ?? []), row.id],
    );
    changed += 1;
  }
} finally {
  await connection.end();
}

console.log(JSON.stringify({ tasks: taskCount, changed, targets: targetCount, targetsWithBusinessModules: moduleTargetCount }));

async function readEnvironment(path) {
  const content = await readFile(path, 'utf8');
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    result[line.slice(0, separator).trim()] = value;
  }
  return result;
}
