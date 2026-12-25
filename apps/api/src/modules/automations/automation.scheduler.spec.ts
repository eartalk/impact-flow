import type { Project } from '@impact-flow/contracts';
import { AutomationScheduler } from './automation.scheduler';

describe('AutomationScheduler', () => {
  it('starts regression analysis after a scheduled inspection when enabled', async () => {
    const project = inspectedProject();
    const projects = {
      cleanupInspectionLogs: jest.fn().mockResolvedValue(undefined),
      list: jest.fn().mockResolvedValue([project]),
      inspectVersion: jest.fn().mockResolvedValue(project),
    };
    const analyses = { create: jest.fn().mockResolvedValue(undefined) };
    const policies = {
      getConfig: jest.fn().mockResolvedValue({
        autoInspectionEnabled: true,
        autoChangeAnalysisEnabled: true,
        updatedAt: null,
      }),
    };
    const scheduler = new AutomationScheduler(
      projects as never,
      analyses as never,
      policies as never,
      { notifyInspectionTransitions: jest.fn() } as never,
    );

    await (scheduler as unknown as { inspect(): Promise<void> }).inspect();

    expect(projects.list).toHaveBeenCalled();
    expect(projects.inspectVersion).toHaveBeenCalledWith(
      project.id,
      'SCHEDULED',
    );
    expect(analyses.create).toHaveBeenCalledWith(project.id);
  });

  it('does not inspect or analyze projects when automatic inspection is disabled', async () => {
    const projects = {
      cleanupInspectionLogs: jest.fn().mockResolvedValue(undefined),
      list: jest.fn().mockResolvedValue([inspectedProject()]),
      inspectVersion: jest.fn(),
    };
    const analyses = { create: jest.fn() };
    const policies = {
      getConfig: jest.fn().mockResolvedValue({
        autoInspectionEnabled: false,
        autoChangeAnalysisEnabled: false,
        updatedAt: null,
      }),
    };
    const scheduler = new AutomationScheduler(
      projects as never,
      analyses as never,
      policies as never,
      { notifyInspectionTransitions: jest.fn() } as never,
    );

    await (scheduler as unknown as { inspect(): Promise<void> }).inspect();

    expect(projects.inspectVersion).not.toHaveBeenCalled();
    expect(analyses.create).not.toHaveBeenCalled();
  });

  it('notifies only when an inspection transitions from success to failed', async () => {
    const before = inspectedProject();
    const after = {
      ...before,
      checkStatus: 'FAILED' as const,
      checkError: 'remote permission denied',
    };
    const projects = {
      cleanupInspectionLogs: jest.fn().mockResolvedValue(undefined),
      list: jest.fn().mockResolvedValue([before]),
      inspectVersion: jest.fn().mockResolvedValue(after),
    };
    const notifications = { notifyInspectionTransitions: jest.fn().mockResolvedValue(true) };
    const scheduler = new AutomationScheduler(
      projects as never,
      { create: jest.fn() } as never,
      {
        getConfig: jest.fn().mockResolvedValue({
          autoInspectionEnabled: true,
          autoChangeAnalysisEnabled: false,
          updatedAt: null,
        }),
      } as never,
      notifications as never,
    );

    await (scheduler as unknown as { inspect(): Promise<void> }).inspect();

    expect(notifications.notifyInspectionTransitions).toHaveBeenCalledWith({
      failed: [after],
      recovered: [],
    });
  });
});

function inspectedProject(): Project {
  return {
    id: 'project-1',
    name: '订单服务',
    code: 'order-service',
    repositoryUrl: 'https://example.test/order.git',
    productionBranch: 'production',
    lastAnalyzedCommit: 'base',
    detectedCommit: 'target',
    previousDetectedCommit: 'base',
    pendingCommitCount: 1,
    pendingCommits: [],
    lastCheckedAt: new Date().toISOString(),
    checkStatus: 'SUCCESS',
    checkError: null,
    createdAt: new Date().toISOString(),
  };
}
