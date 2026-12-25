import type { GitGateway } from '../../core/ports/git.gateway';
import type {
  CommitSummary,
  CreateProjectInput,
  InspectionLog,
  InspectionTrigger,
  Project,
  UpdateProjectInput,
} from '@impact-flow/contracts';
import type { ProjectRepository } from '../../core/ports/project.repository';
import { ProjectsService } from './projects.service';
import type { PendingNotificationsService } from '../pending-notifications/pending-notifications.service';

function notificationService() {
  return {
    notifyIfNeeded: jest.fn().mockResolvedValue(false),
  } as unknown as PendingNotificationsService;
}

class FakeProjectRepository implements ProjectRepository {
  private projects: Project[] = [];
  private inspectionLogs: InspectionLog[] = [];
  deletionImpact = {
    analysisTaskCount: 0,
    inspectionLogCount: 0,
    notificationDeliveryCount: 0,
  };
  forceRemoveCalls: string[] = [];

  async findAll() {
    return this.projects;
  }
  async findById(id: string) {
    return this.projects.find((project) => project.id === id) ?? null;
  }
  async findByCode(code: string) {
    return this.projects.find((project) => project.code === code) ?? null;
  }
  async create(input: CreateProjectInput) {
    const project: Project = {
      id: `project-${this.projects.length + 1}`,
      ...input,
      lastAnalyzedCommit: null,
      detectedCommit: null,
      previousDetectedCommit: null,
      pendingCommitCount: 0,
      pendingCommits: [],
      lastCheckedAt: null,
      checkStatus: 'IDLE',
      checkError: null,
      createdAt: new Date().toISOString(),
    };
    this.projects.push(project);
    return project;
  }
  async update(id: string, input: UpdateProjectInput) {
    const project = await this.readById(id);
    if (!project) throw new Error('not found');
    Object.assign(project, input);
    return project;
  }
  async remove(id: string) {
    this.projects = this.projects.filter((project) => project.id !== id);
  }
  async getDeletionImpact(id: string) {
    const totalCount = Object.values(this.deletionImpact).reduce(
      (sum, count) => sum + count,
      0,
    );
    return {
      projectId: id,
      ...this.deletionImpact,
      totalCount,
      requiresForce: totalCount > 0,
    };
  }
  async forceRemove(id: string) {
    this.forceRemoveCalls.push(id);
    await this.remove(id);
  }
  async updateLastAnalyzedCommit(id: string, commit: string) {
    const project = await this.readById(id);
    if (project) project.lastAnalyzedCommit = commit;
  }
  async setSkipRemaining(id: string, count: number) {
    const project = await this.readById(id);
    if (project) project.skipRemaining = count;
  }
  async markInspectionRunning(id: string) {
    const project = await this.readById(id);
    if (project) project.checkStatus = 'RUNNING';
  }
  async completeInspection(
    id: string,
    input: {
      detectedCommit: string;
      previousDetectedCommit: string;
      pendingCommits: CommitSummary[];
    },
  ) {
    const project = await this.readById(id);
    if (!project) throw new Error('not found');
    Object.assign(project, {
      ...input,
      pendingCommitCount: input.pendingCommits.length,
      checkStatus: 'SUCCESS' as const,
      checkError: null,
      lastCheckedAt: new Date().toISOString(),
    });
    return project;
  }
  async failInspection(id: string, errorMessage: string) {
    const project = await this.readById(id);
    if (!project) throw new Error('not found');
    project.checkStatus = 'FAILED';
    project.checkError = errorMessage;
    return project;
  }
  async createInspectionLog(
    projectId: string,
    triggerType: InspectionTrigger,
  ) {
    const project = await this.readById(projectId);
    if (!project) throw new Error('not found');
    const id = `log-${this.inspectionLogs.length + 1}`;
    this.inspectionLogs.push({
      id,
      projectId,
      projectName: project.name,
      projectCode: project.code,
      triggerType,
      status: 'RUNNING',
      detectedCommit: null,
      pendingCommitCount: 0,
      errorMessage: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    });
    return id;
  }
  async completeInspectionLog(
    id: string,
    input: { detectedCommit: string; pendingCommitCount: number },
  ) {
    const log = this.inspectionLogs.find((item) => item.id === id);
    if (log) Object.assign(log, input, { status: 'SUCCESS', finishedAt: new Date().toISOString() });
  }
  async failInspectionLog(id: string, errorMessage: string) {
    const log = this.inspectionLogs.find((item) => item.id === id);
    if (log) Object.assign(log, { status: 'FAILED', errorMessage, finishedAt: new Date().toISOString() });
  }
  async findInspectionLogs(_query: unknown) {
    return {
      items: this.inspectionLogs,
      total: this.inspectionLogs.length,
      page: 1,
      pageSize: 10,
      totalPages: 1,
      summary: {
        success: this.inspectionLogs.filter((log) => log.status === 'SUCCESS').length,
        failed: this.inspectionLogs.filter((log) => log.status === 'FAILED').length,
        running: this.inspectionLogs.filter((log) => log.status === 'RUNNING').length,
      },
    };
  }
  private readById(id: string) {
    return this.projects.find((project) => project.id === id) ?? null;
  }

  async cleanupInspectionLogs() {
    return 0;
  }
}

describe('ProjectsService', () => {
  it('checks the configured repository and production branch', async () => {
    const repository = new FakeProjectRepository();
    const git: GitGateway = {
      testConnection: jest.fn().mockResolvedValue({ remoteCommit: 'abc123' }),
      detectVersion: jest.fn(),
      listCommits: jest.fn(),
      analyzeRange: jest.fn(),
    };
    const service = new ProjectsService(repository, git, notificationService());
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });

    const result = await service.testConnection(project.id);

    expect(result).toEqual(
      expect.objectContaining({ success: true, remoteCommit: 'abc123' }),
    );
    expect(git.testConnection).toHaveBeenCalledWith({
      repositoryUrl: project.repositoryUrl,
      productionBranch: 'production',
    });
  });

  it('uses the configured branch and returns the detected version', async () => {
    const repository = new FakeProjectRepository();
    const git: GitGateway = {
      testConnection: jest.fn(),
      detectVersion: jest.fn().mockResolvedValue({
        baseCommit: 'abc123',
        targetCommit: 'def456',
        baseSource: 'FIRST_PARENT',
      }),
      listCommits: jest.fn().mockResolvedValue([]),
      analyzeRange: jest.fn(),
    };
    const service = new ProjectsService(repository, git, notificationService());
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });

    const result = await service.detectVersion(project.id);

    expect(result.targetCommit).toBe('def456');
    expect(result.hasChanges).toBe(true);
    expect(git.detectVersion).toHaveBeenCalledWith(
      expect.objectContaining({ productionBranch: 'production' }),
    );
  });

  it('persists the inspected remote version and pending commits', async () => {
    const repository = new FakeProjectRepository();
    const git: GitGateway = {
      testConnection: jest.fn(),
      detectVersion: jest.fn().mockResolvedValue({
        baseCommit: 'abc123',
        targetCommit: 'def456',
        baseSource: 'FIRST_PARENT',
      }),
      listCommits: jest.fn().mockResolvedValue([
        {
          sha: 'def456',
          shortSha: 'def456',
          author: 'tester',
          subject: '新增接口',
          committedAt: '2026-09-18T00:00:00.000Z',
        },
      ]),
      analyzeRange: jest.fn(),
    };
    const notifications = notificationService();
    const service = new ProjectsService(repository, git, notifications);
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });

    const result = await service.inspectVersion(project.id);

    expect(result.checkStatus).toBe('SUCCESS');
    expect(result.detectedCommit).toBe('def456');
    expect(result.previousDetectedCommit).toBe('abc123');
    expect(result.pendingCommitCount).toBe(1);
    expect((await repository.findInspectionLogs({})).items[0]).toEqual(
      expect.objectContaining({ status: 'SUCCESS', triggerType: 'MANUAL' }),
    );
    expect(notifications.notifyIfNeeded).toHaveBeenCalledWith(
      expect.objectContaining({
        project: expect.objectContaining({ id: project.id }),
        baseCommit: 'abc123',
        targetCommit: 'def456',
        commits: expect.any(Array),
      }),
    );
  });

  it('lists all projects', async () => {
    const repository = new FakeProjectRepository();
    const service = new ProjectsService(
      repository,
      { testConnection: jest.fn(), detectVersion: jest.fn(), listCommits: jest.fn(), analyzeRange: jest.fn() },
      notificationService(),
    );
    await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });
    await service.create({
      name: '订单服务',
      code: 'order-service',
      repositoryUrl: 'git@example.com:trade/order.git',
      productionBranch: 'production',
    });

    const projects = await service.list();

    expect(projects.map((item) => item.code)).toEqual([
      'worksite-service',
      'order-service',
    ]);
  });

  it('requires force when the service has historical records', async () => {
    const repository = new FakeProjectRepository();
    repository.deletionImpact.analysisTaskCount = 2;
    const service = new ProjectsService(
      repository,
      { testConnection: jest.fn(), detectVersion: jest.fn(), listCommits: jest.fn(), analyzeRange: jest.fn() },
      notificationService(),
    );
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });

    await expect(service.remove(project.id)).rejects.toThrow(
      '请使用强制删除',
    );
    expect(await repository.findById(project.id)).not.toBeNull();
  });

  it('force deletes historical records only after exact-name confirmation', async () => {
    const repository = new FakeProjectRepository();
    repository.deletionImpact.analysisTaskCount = 2;
    const service = new ProjectsService(
      repository,
      { testConnection: jest.fn(), detectVersion: jest.fn(), listCommits: jest.fn(), analyzeRange: jest.fn() },
      notificationService(),
    );
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });

    await expect(
      service.remove(project.id, true, '错误名称'),
    ).rejects.toThrow('请输入完整服务名称');
    const result = await service.remove(
      project.id,
      true,
      '工地服务',
    );

    expect(result).toEqual({ deleted: true, forced: true, deletedRecords: 2 });
    expect(repository.forceRemoveCalls).toEqual([project.id]);
    expect(await repository.findById(project.id)).toBeNull();
  });

  it('lists inspection logs', async () => {
    const repository = new FakeProjectRepository();
    const git: GitGateway = {
      testConnection: jest.fn().mockResolvedValue({ remoteCommit: 'abc123' }),
      detectVersion: jest.fn().mockResolvedValue({
        baseCommit: 'base-1',
        targetCommit: 'target-1',
        baseSource: 'FIRST_PARENT',
      }),
      listCommits: jest.fn().mockResolvedValue([]),
      analyzeRange: jest.fn(),
    };
    const service = new ProjectsService(repository, git, notificationService());
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });
    await service.inspectVersion(project.id);

    const logs = await service.listInspectionLogs({});

    expect(logs.total).toBe(1);
  });

  it('triages documentation-only changes as not requiring business regression', async () => {
    const repository = new FakeProjectRepository();
    const git: GitGateway = {
      testConnection: jest.fn(),
      detectVersion: jest.fn(),
      listCommits: jest.fn(),
      analyzeRange: jest.fn().mockResolvedValue({
        commits: [],
        files: [{ path: 'docs/README.md', oldPath: null, changeType: 'M', additions: 3, deletions: 1 }],
        changeEvidence: [],
        additions: 3,
        deletions: 1,
      }),
    };
    const service = new ProjectsService(repository, git, notificationService());
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });
    project.lastAnalyzedCommit = 'aaaa1111';
    project.detectedCommit = 'bbbb2222';
    project.previousDetectedCommit = 'aaaa1111';
    project.pendingCommitCount = 1;

    const result = await service.triage(project.id);

    expect(result.decision).toBe('NOT_REQUIRED');
    expect(result.needsRegression).toBe(false);
    expect(result.counts.ignored).toBe(1);
  });

  it('stores the selected consecutive skip count and advances the baseline', async () => {
    const repository = new FakeProjectRepository();
    const service = new ProjectsService(
      repository,
      { testConnection: jest.fn(), detectVersion: jest.fn(), listCommits: jest.fn(), analyzeRange: jest.fn() },
      notificationService(),
    );
    const project = await service.create({
      name: '工地服务',
      code: 'worksite-service',
      repositoryUrl: 'git@example.com:delivery/worksite.git',
      productionBranch: 'production',
    });
    project.detectedCommit = 'bbbb2222';
    project.pendingCommitCount = 1;
    project.skipRemaining = 0;

    const skipped = await service.skipCurrentChange(project.id, 3);

    expect(skipped).toEqual({ skipped: true, targetCommit: 'bbbb2222', skipRemaining: 2 });
    expect(project.lastAnalyzedCommit).toBe('bbbb2222');
    expect(project.skipRemaining).toBe(2);
  });
});
