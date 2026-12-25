import type { AnalysisTask, RegressionPlan } from '@impact-flow/contracts';
import {
  buildAnalysisTestPlan,
  catalogSummary,
  enrichRegressionPlan,
  matchBusinessApis,
  matchBusinessModulesByPaths,
} from './business-catalog';

describe('business-catalog', () => {
  it('loads the business module catalog from yqz-api-test', () => {
    expect(catalogSummary().modules).toBeGreaterThan(15);
    expect(catalogSummary().apiMappings).toBeGreaterThan(300);
  });

  it('maps a changed API endpoint to its real business module and test file', () => {
    const matches = matchBusinessApis(['POST /face/face/delete']);
    expect(matches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          moduleCode: 'project_sign',
          moduleName: '工地签到',
          testFiles: expect.arrayContaining(['tests/project_sign/test_face_delete.py']),
        }),
      ]),
    );
  });

  it('uses documented source paths to attribute non-HTTP targets', () => {
    const modules = matchBusinessModulesByPaths(['src/screens/project-detail/delivery.tsx']);
    expect(modules.map((module) => module.code)).toContain('project_board');
  });

  it('enriches regression targets and produces a module test plan', () => {
    const plan = {
      version: 4,
      summary: '',
      riskLevel: 'HIGH',
      generatedBy: 'STATIC',
      model: null,
      generatedAt: '',
      unknowns: [],
      targets: [{
        id: 'target-1',
        title: '删除人脸记录',
        scope: '',
        priority: 'P1',
        reason: '',
        verificationPoints: [],
        relatedTests: [],
        entryPoints: ['POST /face/face/delete'],
      }],
    } as unknown as RegressionPlan;

    const enriched = enrichRegressionPlan(plan);
    expect(enriched.targets[0].businessModules?.[0]).toEqual(
      expect.objectContaining({ code: 'project_sign', name: '工地签到' }),
    );
    expect(enriched.targets[0].automatedTestPaths).toContain(
      'tests/project_sign/test_face_delete.py',
    );
    expect(enriched.targets[0].businessScenario).toContain('工地签到');

    const testPlan = buildAnalysisTestPlan({
      id: 'task-1',
      regressionPlan: enriched,
    } as AnalysisTask);
    expect(testPlan.modules[0]).toEqual(
      expect.objectContaining({
        moduleCode: 'project_sign',
        testCommand: 'pytest tests/project_sign -q',
      }),
    );
  });
});
