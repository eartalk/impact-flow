import type { AnalysisTask } from '@impact-flow/contracts';
import { renderAnalysisReport } from './analysis-report.builder';

describe('renderAnalysisReport', () => {
  it('renders a prioritized markdown report with feedback state', () => {
    const task = {
      id: 'task-1',
      projectId: 'project-1',
      projectName: '订单服务',
      baseCommit: '1234567890abcdef',
      targetCommit: 'abcdef1234567890',
      status: 'SUCCESS',
      riskLevel: 'HIGH',
      riskSummary: '影响订单创建',
      impactedModules: [{ name: '订单', reason: '3 个文件变更', fileCount: 3, riskLevel: 'HIGH' }],
      regressionPlan: {
        targets: [
          {
            id: 't2',
            title: '次要检查',
            scope: '日志',
            priority: 'P2',
            reason: '记录变化',
            verificationPoints: ['检查日志字段'],
          },
          {
            id: 't1',
            title: '订单创建',
            scope: '下单接口',
            priority: 'P0',
            reason: '订单核心流程受影响',
            targetType: 'API',
            verificationPoints: ['提交订单成功', '库存正确扣减'],
          },
        ],
      },
      regressionFeedback: [
        { targetId: 't1', decision: 'CONFIRMED', updatedBy: 'u1', updatedByName: '管理员', updatedAt: '' },
      ],
    } as unknown as AnalysisTask;

    const report = renderAnalysisReport(task);

    expect(report).toContain('# Impact Flow 回归分析：订单服务');
    expect(report).toContain('[P0] 订单创建（已确认）');
    expect(report).toContain('提交订单成功');
    expect(report).toContain('[P2] 次要检查（待确认）');
    expect(report.indexOf('订单创建')).toBeLessThan(report.indexOf('次要检查'));
  });
});
