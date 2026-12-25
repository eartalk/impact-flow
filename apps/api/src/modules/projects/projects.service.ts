import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { CreateProjectInput } from '@impact-flow/contracts';
import type { UpdateProjectInput } from '@impact-flow/contracts';
import type { Project } from '@impact-flow/contracts';
import type { InspectionTrigger } from '@impact-flow/contracts';
import type { InspectionLogQuery } from '@impact-flow/contracts';
import type { AnalysisTriageResult } from '@impact-flow/contracts';
import {
  PROJECT_REPOSITORY,
  type ProjectRepository,
} from '../../core/ports/project.repository';
import { GIT_GATEWAY, type GitGateway } from '../../core/ports/git.gateway';
import { PendingNotificationsService } from '../pending-notifications/pending-notifications.service';
import { ChangeRelevancePolicy } from '../../core/services/change-relevance.policy';
import { matchBusinessModulesByPaths } from '../../core/services/business-catalog';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);
  private readonly inspections = new Map<string, Promise<Project>>();
  private readonly relevancePolicy = new ChangeRelevancePolicy();

  constructor(
    @Inject(PROJECT_REPOSITORY)
    private readonly projects: ProjectRepository,
    @Inject(GIT_GATEWAY)
    private readonly git: GitGateway,
    private readonly notifications: PendingNotificationsService,
  ) {}

  list() {
    return this.projects.findAll();
  }

  listInspectionLogs(query: InspectionLogQuery) {
    return this.projects.findInspectionLogs(query);
  }

  cleanupInspectionLogs(retentionDays: number) {
    const safeDays = Math.min(Math.max(Math.trunc(retentionDays), 1), 3650);
    const olderThan = new Date(Date.now() - safeDays * 86_400_000);
    return this.projects.cleanupInspectionLogs(olderThan);
  }

  async testConnection(id: string) {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundException('项目不存在');

    try {
      const result = await this.git.testConnection({
        repositoryUrl: project.repositoryUrl,
        productionBranch: project.productionBranch,
      });
      return {
        success: true,
        message: '仓库与生产分支连接正常',
        branch: project.productionBranch,
        remoteCommit: result.remoteCommit,
        checkedAt: new Date().toISOString(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        message,
        branch: project.productionBranch,
        remoteCommit: null,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  async create(input: CreateProjectInput) {
    if (await this.projects.findByCode(input.code)) {
      throw new BadRequestException(`项目编码 ${input.code} 已存在`);
    }
    return this.projects.create(input);
  }

  async update(id: string, input: UpdateProjectInput) {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundException('服务不存在');

    if (input.code && input.code !== project.code) {
      const duplicate = await this.projects.findByCode(input.code);
      if (duplicate && duplicate.id !== id) {
        throw new BadRequestException(`服务编码 ${input.code} 已存在`);
      }
    }
    return this.projects.update(id, input);
  }

  async getDeletionImpact(id: string) {
    const project = await this.projects.findById(id);
    if (!project) {
      throw new NotFoundException('服务不存在');
    }
    const impact = await this.projects.getDeletionImpact(id);
    return { ...impact, projectName: project.name };
  }

  async remove(
    id: string,
    force = false,
    confirmation?: string,
  ) {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundException('服务不存在');

    const impact = await this.projects.getDeletionImpact(id);
    if (force) {
      if (confirmation !== project.name) {
        throw new BadRequestException('请输入完整服务名称以确认永久删除');
      }
      await this.projects.forceRemove(id);
      return { deleted: true, forced: true, deletedRecords: impact.totalCount };
    }

    if (impact.requiresForce) {
      throw new ConflictException(
        `该服务关联 ${impact.analysisTaskCount} 次回归分析，请使用强制删除`,
      );
    }
    try {
      await this.projects.remove(id);
      return { deleted: true, forced: false, deletedRecords: impact.totalCount };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'ER_ROW_IS_REFERENCED_2') {
        throw new ConflictException('该服务已有分析记录，不能直接删除');
      }
      throw error;
    }
  }

  async detectVersion(id: string) {
    const project = await this.projects.findById(id);
    if (!project) {
      throw new NotFoundException('项目不存在');
    }

    const version = await this.git.detectVersion({
      projectId: project.id,
      repositoryUrl: project.repositoryUrl,
      productionBranch: project.productionBranch,
      lastAnalyzedCommit: project.lastAnalyzedCommit,
    });

    return {
      projectId: project.id,
      branch: project.productionBranch,
      ...version,
      hasChanges: version.baseCommit !== version.targetCommit,
      detectedAt: new Date().toISOString(),
    };
  }

  async inspectVersion(
    id: string,
    triggerType: InspectionTrigger = 'MANUAL',
  ): Promise<Project> {
    const running = this.inspections.get(id);
    if (running) return running;

    const inspection = this.runInspection(id, triggerType).finally(() => {
      this.inspections.delete(id);
    });
    this.inspections.set(id, inspection);
    return inspection;
  }

  async inspectAll(triggerType: InspectionTrigger = 'MANUAL') {
    const projects = await this.projects.findAll();
    return Promise.all(
      projects.map((project) => this.inspectVersion(project.id, triggerType)),
    );
  }

  /**
   * 在创建真正的分析任务、调用 AI 之前做一次确定性预检。
   * 只读取 Git diff 和文件分类，不调用 AI。
   */
  async triage(id: string): Promise<AnalysisTriageResult> {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundException('项目不存在');
    const targetCommit = project.detectedCommit;
    const baseCommit =
      project.lastAnalyzedCommit ?? project.previousDetectedCommit;
    const counts = { businessRelevant: 0, technicalValidation: 0, ignored: 0, needsReview: 0 };
    const empty = (decision: AnalysisTriageResult['decision'], summary: string): AnalysisTriageResult => ({
      projectId: id,
      decision,
      needsRegression: false,
      summary,
      reasons: [],
      baseCommit: baseCommit ?? null,
      targetCommit: targetCommit ?? null,
      changedFileCount: 0,
      counts,
      affectedModules: [],
      skipRemaining: project.skipRemaining ?? 0,
    });

    if ((project.skipRemaining ?? 0) > 0) {
      const skipped = await this.skipCurrentChange(id);
      return {
        ...empty('SKIPPED', `本次版本已按连续跳过设置自动跳过，剩余跳过 ${skipped.skipRemaining} 次。`),
        skipRemaining: skipped.skipRemaining,
      };
    }
    if (!targetCommit || !baseCommit) {
      return empty('NO_CHANGES', '请先完成生产分支巡检，当前没有可预检的版本范围。');
    }
    if (targetCommit === baseCommit) {
      return empty('NO_CHANGES', '当前版本与上次已处理版本相同，没有新的待检测变更。');
    }

    const range = await this.git.analyzeRange({
      projectId: project.id,
      repositoryUrl: project.repositoryUrl,
      productionBranch: project.productionBranch,
      baseCommit,
      targetCommit,
    });
    const relevance = this.relevancePolicy.evaluate(range.files);
    const summary = relevance.summary;
    const decision: AnalysisTriageResult['decision'] =
      summary.businessRelevant > 0
        ? 'REQUIRED'
        : summary.needsReview > 0 || summary.technicalValidation > 0
          ? 'REVIEW'
          : 'NOT_REQUIRED';
    const affectedModules = matchBusinessModulesByPaths(
      range.files.map((file) => file.path),
    );
    const reasons = [...new Set(
      summary.decisions
        .filter((item) => item.classification !== 'IGNORED')
        .map((item) => item.reason),
    )].slice(0, 5);

    return {
      projectId: id,
      decision,
      needsRegression: summary.businessRelevant > 0,
      summary:
        decision === 'REQUIRED'
          ? `检测到 ${summary.businessRelevant} 个运行时业务文件变更，建议执行回归分析。`
          : decision === 'REVIEW'
            ? `检测到技术/待确认变更（业务相关 ${summary.businessRelevant}，待确认 ${summary.needsReview}，技术验证 ${summary.technicalValidation}），建议人工确认后决定是否分析。`
            : '本次变更只包含文档或非运行时文件，对业务没有影响，可以跳过分析。',
      reasons,
      baseCommit,
      targetCommit,
      changedFileCount: range.files.length,
      counts: {
        businessRelevant: summary.businessRelevant,
        technicalValidation: summary.technicalValidation,
        ignored: summary.ignored,
        needsReview: summary.needsReview,
      },
      affectedModules,
      skipRemaining: 0,
    };
  }

  async skipCurrentChange(id: string, count?: number) {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundException('项目不存在');
    const targetCommit = project.detectedCommit;
    if (!targetCommit) {
      throw new BadRequestException('当前没有可跳过的版本');
    }
    let remaining: number;
    if (count === undefined) {
      remaining = Math.max(0, (project.skipRemaining ?? 0) - 1);
    } else {
      const total = Number(count);
      if (!Number.isInteger(total) || total < 1 || total > 20) {
        throw new BadRequestException('跳过次数必须是 1-20 的整数');
      }
      remaining = total - 1;
    }
    await this.projects.updateLastAnalyzedCommit(id, targetCommit);
    await this.projects.setSkipRemaining(id, remaining);
    return { skipped: true, targetCommit, skipRemaining: remaining };
  }

  private async runInspection(
    id: string,
    triggerType: InspectionTrigger,
  ): Promise<Project> {
    const project = await this.projects.findById(id);
    if (!project) throw new NotFoundException('项目不存在');

    const logId = await this.projects.createInspectionLog(id, triggerType);
    await this.projects.markInspectionRunning(id);
    try {
      const version = await this.git.detectVersion({
        projectId: project.id,
        repositoryUrl: project.repositoryUrl,
        productionBranch: project.productionBranch,
        lastAnalyzedCommit: project.lastAnalyzedCommit,
      });
      // listCommits 仅返回生产分支第一父链上的 Merge Commit。
      // 字段名 pendingCommits 为数据库和API历史兼容保留，业务含义为“待检测合并”。
      const pendingCommits = await this.git.listCommits({
        projectId: project.id,
        repositoryUrl: project.repositoryUrl,
        productionBranch: project.productionBranch,
        baseCommit: version.baseCommit,
        targetCommit: version.targetCommit,
      });
      const previousDetectedCommit =
        version.targetCommit === project.detectedCommit
          ? project.previousDetectedCommit ?? version.baseCommit
          : project.detectedCommit ?? version.baseCommit;

      const result = await this.projects.completeInspection(id, {
        detectedCommit: version.targetCommit,
        previousDetectedCommit,
        pendingCommits,
      });
      await this.projects.completeInspectionLog(logId, {
        detectedCommit: version.targetCommit,
        pendingCommitCount: pendingCommits.length,
      });
      try {
        await this.notifications.notifyIfNeeded({
          project: result,
          baseCommit: version.baseCommit,
          targetCommit: version.targetCommit,
          commits: pendingCommits,
        });
      } catch (notificationError) {
        const notificationMessage =
          notificationError instanceof Error
            ? notificationError.message
            : String(notificationError);
        this.logger.warn(
          '待检测通知发送失败（' + project.code + '）：' + notificationMessage,
        );
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const result = await this.projects.failInspection(id, message);
      await this.projects.failInspectionLog(logId, message);
      return result;
    }
  }
}
