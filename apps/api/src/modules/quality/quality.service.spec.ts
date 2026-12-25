import { QualityService } from './quality.service';

describe('QualityService', () => {
  it('summarizes analysis, feedback, inspection and project health', async () => {
    const now = new Date().toISOString();
    const query = jest
      .fn()
      .mockResolvedValueOnce([[
        {
          status: 'SUCCESS',
          created_at: now,
          started_at: '2026-12-24T10:00:00.000Z',
          finished_at: '2026-12-24T10:00:30.000Z',
          risk_level: 'HIGH',
          attempt_count: 1,
          regression_plan: JSON.stringify({
            targets: [
              { id: 't1', priority: 'P0', confidence: 'HIGH', coverageStatus: 'CONFIRMED', businessModules: [{ code: 'project_sign', name: '工地签到', testPath: 'tests/project_sign' }] },
              { id: 't2', priority: 'P2', confidence: 'LOW', coverageStatus: 'NEEDS_REVIEW' },
            ],
          }),
          regression_feedback: JSON.stringify([
            { targetId: 't1', decision: 'CONFIRMED' },
          ]),
        },
        {
          status: 'FAILED',
          created_at: now,
          started_at: null,
          finished_at: null,
          risk_level: null,
          attempt_count: 1,
          regression_plan: null,
          regression_feedback: null,
        },
      ]])
      .mockResolvedValueOnce([[{ status: 'SUCCESS', total: 2 }, { status: 'FAILED', total: 1 }]])
      .mockResolvedValueOnce([[{ message: 'boom', total: 1 }]])
      .mockResolvedValueOnce([[
        { code: 'a-service', check_status: 'SUCCESS', last_checked_at: now, check_error: null },
        { code: 'b-service', check_status: 'FAILED', last_checked_at: now, check_error: 'auth error' },
      ]]);
    const service = new QualityService({ connection: jest.fn().mockResolvedValue({ query }) } as never);

    const report = await service.report();

    expect(report.analyses.total).toBe(2);
    expect(report.analyses.successRate).toBe(0.5);
    expect(report.regressionTargets.total).toBe(2);
    expect(report.regressionTargets.feedback).toEqual({
      confirmed: 1,
      excluded: 0,
      pending: 1,
      decisionRate: 1,
    });
    expect(report.businessAttribution).toEqual({
      targetsWithBusinessModules: 1,
      attributionRate: 0.5,
      targetsWithAutomatedTests: 0,
      testCoverageRate: 0,
      byModule: { 工地签到: 1 },
    });
    expect(report.inspections.total).toBe(3);
    expect(report.inspections.topErrors[0]).toEqual({ message: 'boom', count: 1 });
    expect(report.projects.failing[0].code).toBe('b-service');
  });
});
