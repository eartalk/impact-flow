#!/usr/bin/env node
/**
 * Impact Flow 分析质量快照。
 *
 * 用法：
 *   pnpm --filter @impact-flow/api report:quality
 *   pnpm --filter @impact-flow/api report:quality -- --days 30
 *   pnpm --filter @impact-flow/api report:quality -- --json
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const daysIndex = args.indexOf('--days');
const days = daysIndex >= 0 ? Number(args[daysIndex + 1]) : null;
if (days !== null && (!Number.isFinite(days) || days <= 0)) {
  throw new Error('--days 需要是大于 0 的数字');
}

const workspaceRoot = resolve(import.meta.dirname, '../../..');
const env = await readEnvironment(resolve(workspaceRoot, '.env'));
let password = env.DATABASE_PASSWORD ?? '';
if (env.DATABASE_PASSWORD_BASE64) {
  password = Buffer.from(env.DATABASE_PASSWORD_BASE64, 'base64').toString('utf8').trim();
}
if (env.DATABASE_PASSWORD_FILE) {
  password = (await readFile(resolve(workspaceRoot, env.DATABASE_PASSWORD_FILE), 'utf8')).trim();
}

const connection = await mysql.createConnection({
  host: env.DATABASE_HOST ?? '127.0.0.1',
  port: Number(env.DATABASE_PORT ?? 3306),
  user: env.DATABASE_USER ?? 'root',
  password,
  database: env.DATABASE_NAME ?? 'impact_flow',
  charset: 'utf8mb4',
});

try {
  const since = days ? new Date(Date.now() - days * 86_400_000) : null;
  const taskWhere = since ? 'WHERE created_at >= ?' : '';
  const taskParams = since ? [since] : [];
  const [taskRows] = await connection.query(
    `SELECT id, project_id, status, created_at, started_at, finished_at,
            risk_level, regression_plan, regression_feedback, attempt_count
     FROM analysis_task ${taskWhere} ORDER BY created_at DESC`,
    taskParams,
  );

  const analyses = {
    total: taskRows.length,
    byStatus: {},
    byRiskLevel: {},
    successRate: null,
    avgDurationMs: null,
    p95DurationMs: null,
    totalAttempts: 0,
  };
  const businessAttribution = {
    targetsWithBusinessModules: 0,
    attributionRate: null,
    targetsWithAutomatedTests: 0,
    testCoverageRate: null,
    byModule: {},
  };
  const targets = {
    total: 0,
    averagePerAnalysis: null,
    byPriority: {},
    byConfidence: {},
    byCoverageStatus: {},
    feedback: { confirmed: 0, excluded: 0, pending: 0, decisionRate: null },
  };
  const durations = [];
  let successfulAnalyses = 0;

  for (const row of taskRows) {
    analyses.byStatus[row.status] = (analyses.byStatus[row.status] ?? 0) + 1;
    analyses.totalAttempts += Number(row.attempt_count ?? 0);
    if (row.status === 'SUCCESS') {
      successfulAnalyses += 1;
      if (row.risk_level) analyses.byRiskLevel[row.risk_level] = (analyses.byRiskLevel[row.risk_level] ?? 0) + 1;
      const start = new Date(row.started_at ?? row.created_at).getTime();
      const end = row.finished_at ? new Date(row.finished_at).getTime() : null;
      if (end !== null && Number.isFinite(start) && end >= start) durations.push(end - start);

      const plan = toObject(row.regression_plan);
      const planTargets = Array.isArray(plan?.targets) ? plan.targets : [];
      targets.total += planTargets.length;
      for (const target of planTargets) {
        bump(targets.byPriority, target.priority ?? 'UNKNOWN');
        bump(targets.byConfidence, target.confidence ?? 'UNKNOWN');
        bump(targets.byCoverageStatus, target.coverageStatus ?? 'UNKNOWN');
        if (target.businessModules?.length) {
          businessAttribution.targetsWithBusinessModules += 1;
          for (const module of target.businessModules) {
            bump(businessAttribution.byModule, module.name);
          }
        }
        if (target.automatedTestPaths?.length) {
          businessAttribution.targetsWithAutomatedTests += 1;
        }
      }

      const parsedFeedback = toObject(row.regression_feedback);
      const feedback = Array.isArray(parsedFeedback) ? parsedFeedback : [];
      const decisions = new Map();
      for (const item of feedback) {
        if (item?.targetId) decisions.set(item.targetId, item.decision);
      }
      for (const target of planTargets) {
        const decision = decisions.get(target.id) ?? 'PENDING';
        if (decision === 'CONFIRMED') targets.feedback.confirmed += 1;
        else if (decision === 'EXCLUDED') targets.feedback.excluded += 1;
        else targets.feedback.pending += 1;
      }
    }
  }

  analyses.successRate = analyses.total
    ? Number(((analyses.byStatus.SUCCESS ?? 0) / analyses.total).toFixed(3))
    : null;
  if (durations.length) {
    const sorted = [...durations].sort((a, b) => a - b);
    analyses.avgDurationMs = Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length);
    analyses.p95DurationMs = Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]);
  }
  targets.averagePerAnalysis = successfulAnalyses
    ? Number((targets.total / successfulAnalyses).toFixed(1))
    : null;
  const decided = targets.feedback.confirmed + targets.feedback.excluded;
  targets.feedback.decisionRate = decided
    ? Number((targets.feedback.confirmed / decided).toFixed(3))
    : null;
  businessAttribution.attributionRate = targets.total
    ? Number((businessAttribution.targetsWithBusinessModules / targets.total).toFixed(3))
    : null;
  businessAttribution.testCoverageRate = targets.total
    ? Number((businessAttribution.targetsWithAutomatedTests / targets.total).toFixed(3))
    : null;

  const logWhere = since ? 'WHERE started_at >= ?' : '';
  const logParams = since ? [since] : [];
  const [inspectionRows] = await connection.query(
    `SELECT status, COUNT(*) AS count
     FROM project_inspection_log ${logWhere} GROUP BY status`,
    logParams,
  );
  const inspections = { total: 0, byStatus: {}, successRate: null, topErrors: [] };
  for (const row of inspectionRows) {
    inspections.byStatus[row.status] = Number(row.count);
    inspections.total += Number(row.count);
  }
  inspections.successRate = inspections.total
    ? Number(((inspections.byStatus.SUCCESS ?? 0) / inspections.total).toFixed(3))
    : null;
  const [errorRows] = await connection.query(
    `SELECT LEFT(error_message, 240) AS message, COUNT(*) AS count
     FROM project_inspection_log
     ${logWhere ? `${logWhere} AND` : 'WHERE'} status = 'FAILED'
     GROUP BY message ORDER BY count DESC LIMIT 5`,
    logParams,
  );
  inspections.topErrors = errorRows.map((row) => ({ message: row.message, count: Number(row.count) }));

  const [projectRows] = await connection.query(
    `SELECT code, check_status, last_checked_at, LEFT(check_error, 240) AS check_error
     FROM project ORDER BY code`,
  );
  const projects = {
    total: projectRows.length,
    byCheckStatus: {},
    failing: projectRows
      .filter((row) => row.check_status === 'FAILED')
      .map((row) => ({ code: row.code, lastCheckedAt: row.last_checked_at, error: row.check_error })),
  };
  for (const row of projectRows) bump(projects.byCheckStatus, row.check_status);

  const report = {
    generatedAt: new Date().toISOString(),
    windowDays: days,
    analyses,
    regressionTargets: targets,
    businessAttribution,
    inspections,
    projects,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printReport(report);
  }
} finally {
  await connection.end();
}

function bump(bucket, key) {
  bucket[key] = (bucket[key] ?? 0) + 1;
}

function toObject(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}

function pct(value) {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function printReport(report) {
  console.log(`Impact Flow 分析质量快照 · ${report.generatedAt}`);
  console.log(`统计范围：${report.windowDays ? `最近 ${report.windowDays} 天` : '全量'}`);
  console.log('');
  console.log('分析任务');
  console.log(`  总数 ${report.analyses.total}，成功率 ${pct(report.analyses.successRate)}`);
  console.log(`  状态 ${JSON.stringify(report.analyses.byStatus)}`);
  console.log(`  风险分布 ${JSON.stringify(report.analyses.byRiskLevel)}`);
  console.log(`  平均耗时 ${report.analyses.avgDurationMs ?? '—'} ms，P95 ${report.analyses.p95DurationMs ?? '—'} ms`);
  console.log('');
  console.log('回归目标');
  console.log(`  总数 ${report.regressionTargets.total}，平均每次分析 ${report.regressionTargets.averagePerAnalysis ?? '—'} 条`);
  console.log(`  优先级 ${JSON.stringify(report.regressionTargets.byPriority)}`);
  console.log(`  置信度 ${JSON.stringify(report.regressionTargets.byConfidence)}`);
  console.log(`  覆盖状态 ${JSON.stringify(report.regressionTargets.byCoverageStatus)}`);
  console.log(
    `  业务归属 ${report.businessAttribution.targetsWithBusinessModules} / ${report.regressionTargets.total}（${pct(report.businessAttribution.attributionRate)}），有自动化测试 ${report.businessAttribution.targetsWithAutomatedTests}`,
  );
  console.log(
    `  人工反馈 确认 ${report.regressionTargets.feedback.confirmed} / 排除 ${report.regressionTargets.feedback.excluded} / 待确认 ${report.regressionTargets.feedback.pending}，确认率 ${pct(report.regressionTargets.feedback.decisionRate)}`,
  );
  console.log('');
  console.log('自动巡检');
  console.log(`  总数 ${report.inspections.total}，成功率 ${pct(report.inspections.successRate)}`);
  console.log(`  状态 ${JSON.stringify(report.inspections.byStatus)}`);
  for (const error of report.inspections.topErrors) {
    console.log(`  失败原因 ×${error.count}: ${String(error.message ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  }
  console.log('');
  console.log('项目当前巡检状态');
  console.log(`  ${JSON.stringify(report.projects.byCheckStatus)}`);
  for (const item of report.projects.failing) {
    console.log(`  失败 ${item.code}: ${String(item.error ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  }
}

async function readEnvironment(path) {
  const content = await readFile(path, 'utf8');
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}
