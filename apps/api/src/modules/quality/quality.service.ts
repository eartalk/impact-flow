import { Injectable } from '@nestjs/common';
import type { RowDataPacket } from 'mysql2/promise';
import type { AnalysisTask, QualityReport } from '@impact-flow/contracts';
import { DatabaseService } from '../../infrastructure/persistence/database.service';

type TaskRow = RowDataPacket & {
  status: string;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  risk_level: string | null;
  regression_plan: string | AnalysisTask['regressionPlan'] | null;
  regression_feedback: string | AnalysisTask['regressionFeedback'] | null;
  attempt_count: number | null;
};

type CountRow = RowDataPacket & { total: number | string };

@Injectable()
export class QualityService {
  constructor(private readonly database: DatabaseService) {}

  async report(days?: number): Promise<QualityReport> {
    const db = await this.database.connection();
    const since = days ? new Date(Date.now() - days * 86_400_000) : null;
    const where = since ? 'WHERE created_at >= ?' : '';
    const params = since ? [since] : [];
    const [taskRows] = await db.query<TaskRow[]>(
      `SELECT status, created_at, started_at, finished_at, risk_level,
              regression_plan, regression_feedback, attempt_count
       FROM analysis_task ${where} ORDER BY created_at DESC`,
      params,
    );

    const analyses: QualityReport['analyses'] = {
      total: taskRows.length,
      byStatus: {},
      byRiskLevel: {},
      successRate: null,
      avgDurationMs: null,
      p95DurationMs: null,
      totalAttempts: 0,
    };
    const targets: QualityReport['regressionTargets'] = {
      total: 0,
      averagePerAnalysis: null,
      byPriority: {},
      byConfidence: {},
      byCoverageStatus: {},
      feedback: { confirmed: 0, excluded: 0, pending: 0, decisionRate: null },
    };
    const durations: number[] = [];
    let successful = 0;
    const businessAttribution: QualityReport['businessAttribution'] = {
      targetsWithBusinessModules: 0,
      attributionRate: null,
      targetsWithAutomatedTests: 0,
      testCoverageRate: null,
      byModule: {},
    };
    let allTargets = 0;

    for (const row of taskRows) {
      bump(analyses.byStatus, row.status);
      analyses.totalAttempts += Number(row.attempt_count ?? 0);
      if (row.status !== 'SUCCESS') continue;
      successful += 1;
      if (row.risk_level) bump(analyses.byRiskLevel, row.risk_level);
      const start = new Date(row.started_at ?? row.created_at).getTime();
      const end = row.finished_at ? new Date(row.finished_at).getTime() : null;
      if (end !== null && Number.isFinite(start) && end >= start) durations.push(end - start);

      const plan = parseJson<AnalysisTask['regressionPlan']>(row.regression_plan);
      const planTargets = plan?.targets ?? [];
      targets.total += planTargets.length;
      for (const target of planTargets) {
        bump(targets.byPriority, target.priority ?? 'UNKNOWN');
        bump(targets.byConfidence, target.confidence ?? 'UNKNOWN');
        bump(targets.byCoverageStatus, target.coverageStatus ?? 'UNKNOWN');
        allTargets += 1;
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
      const feedback = parseJson<NonNullable<AnalysisTask['regressionFeedback']>>(row.regression_feedback) ?? [];
      const decisions = new Map(feedback.map((item) => [item.targetId, item.decision]));
      for (const target of planTargets) {
        const decision = decisions.get(target.id) ?? 'PENDING';
        if (decision === 'CONFIRMED') targets.feedback.confirmed += 1;
        else if (decision === 'EXCLUDED') targets.feedback.excluded += 1;
        else targets.feedback.pending += 1;
      }
    }

    analyses.successRate = rate(analyses.byStatus.SUCCESS ?? 0, analyses.total);
    if (durations.length) {
      const sorted = [...durations].sort((a, b) => a - b);
      analyses.avgDurationMs = Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length);
      analyses.p95DurationMs = Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]);
    }
    targets.averagePerAnalysis = successful ? Number((targets.total / successful).toFixed(1)) : null;
    const decided = targets.feedback.confirmed + targets.feedback.excluded;
    targets.feedback.decisionRate = rate(targets.feedback.confirmed, decided);
    businessAttribution.attributionRate = rate(
      businessAttribution.targetsWithBusinessModules,
      allTargets,
    );
    businessAttribution.testCoverageRate = rate(
      businessAttribution.targetsWithAutomatedTests,
      allTargets,
    );

    const logWhere = since ? 'WHERE started_at >= ?' : '';
    const [inspectionRows] = await db.query<CountRow[]>(
      `SELECT status, COUNT(*) AS total FROM project_inspection_log ${logWhere} GROUP BY status`,
      params,
    );
    const inspections: QualityReport['inspections'] = {
      total: 0,
      byStatus: {},
      successRate: null,
      topErrors: [],
    };
    for (const row of inspectionRows) {
      inspections.byStatus[row.status] = Number(row.total);
      inspections.total += Number(row.total);
    }
    inspections.successRate = rate(inspections.byStatus.SUCCESS ?? 0, inspections.total);

    const [errorRows] = await db.query<CountRow[]>(
      `SELECT LEFT(error_message, 240) AS message, COUNT(*) AS total
       FROM project_inspection_log
       ${logWhere ? `${logWhere} AND` : 'WHERE'} status = 'FAILED'
       GROUP BY message ORDER BY total DESC LIMIT 5`,
      params,
    );
    inspections.topErrors = errorRows.map((row) => ({
      message: (row as unknown as { message: string | null }).message,
      count: Number(row.total),
    }));

    const [projectRows] = await db.query<(RowDataPacket & {
      code: string;
      check_status: string;
      last_checked_at: string | null;
      check_error: string | null;
    })[]>(
      'SELECT code, check_status, last_checked_at, LEFT(check_error, 240) AS check_error FROM project ORDER BY code',
    );
    const projects: QualityReport['projects'] = {
      total: projectRows.length,
      byCheckStatus: {},
      failing: [],
    };
    for (const row of projectRows) {
      bump(projects.byCheckStatus, row.check_status);
      if (row.check_status === 'FAILED') {
        projects.failing.push({
          code: row.code,
          lastCheckedAt: row.last_checked_at,
          error: row.check_error,
        });
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      windowDays: days ?? null,
      analyses,
      regressionTargets: targets,
      businessAttribution,
      inspections,
      projects,
    };
  }
}

function bump(bucket: Record<string, number>, key: string) {
  bucket[key] = (bucket[key] ?? 0) + 1;
}

function rate(value: number, total: number): number | null {
  return total ? Number((value / total).toFixed(3)) : null;
}

function parseJson<T>(value: string | T | null | undefined): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return value;
}
