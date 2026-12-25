import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { AnalysesService } from '../analyses/analyses.service';
import { ProjectsService } from '../projects/projects.service';
import { PendingNotificationsService } from '../pending-notifications/pending-notifications.service';
import { AutomationPoliciesService } from './automation-policies.service';
import { RequirementSourcesService } from '../requirement-sources/requirement-sources.service';

@Injectable()
export class AutomationScheduler
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(AutomationScheduler.name);
  private interval?: NodeJS.Timeout;
  private initialRun?: NodeJS.Timeout;

  constructor(
    private readonly projects: ProjectsService,
    private readonly analyses: AnalysesService,
    private readonly policies: AutomationPoliciesService,
    private readonly notifications: PendingNotificationsService,
    @Optional()
    private readonly requirementSources?: RequirementSourcesService,
  ) {}

  onApplicationBootstrap() {
    const intervalMs = 300_000;

    this.initialRun = setTimeout(() => void this.inspect(), 10_000);
    this.initialRun.unref();
    this.interval = setInterval(() => void this.inspect(), intervalMs);
    this.interval.unref();
    this.logger.log(`生产版本巡检已启动，间隔 ${intervalMs}ms`);
  }

  onModuleDestroy() {
    if (this.initialRun) clearTimeout(this.initialRun);
    if (this.interval) clearInterval(this.interval);
  }

  private async inspect() {
    try {
      await this.projects.cleanupInspectionLogs(30);
      if (this.requirementSources) {
        try {
          await this.requirementSources.syncIfStale();
        } catch (error) {
          this.logger.warn(
            `需求文档定时同步失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const projects = await this.projects.list();
      const automation = await this.policies.getConfig();
      const inspectionResults = await Promise.allSettled(
        projects.map(async (project) => {
          if (!automation.autoInspectionEnabled) return null;
          const previousStatus = project.checkStatus;
          return {
            project: await this.projects.inspectVersion(project.id, 'SCHEDULED'),
            previousStatus,
          };
        }),
      );
      const inspected = inspectionResults.flatMap((result) =>
        result.status === 'fulfilled' && result.value ? [result.value] : [],
      );
      const failed = inspected.filter(
        ({ project }) => project.checkStatus === 'FAILED',
      );
      const newlyFailed = inspected
        .filter(
          ({ project, previousStatus }) =>
            project.checkStatus === 'FAILED' && previousStatus !== 'FAILED',
        )
        .map(({ project }) => project);
      const recovered = inspected
        .filter(
          ({ project, previousStatus }) =>
            project.checkStatus !== 'FAILED' && previousStatus === 'FAILED',
        )
        .map(({ project }) => project);
      if (newlyFailed.length || recovered.length) {
        try {
          await this.notifications.notifyInspectionTransitions({
            failed: newlyFailed,
            recovered,
          });
        } catch (error) {
          this.logger.warn(
            `巡检状态通知发送失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      const quotaSkipped = new Set<string>();
      for (const { project } of inspected) {
        if (
          project.checkStatus === 'SUCCESS' &&
          project.pendingCommitCount > 0 &&
          (project.skipRemaining ?? 0) > 0
        ) {
          try {
            await this.projects.skipCurrentChange(project.id);
            quotaSkipped.add(project.id);
          } catch (error) {
            this.logger.warn(
              `连续跳过失败（${project.code}）：${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }
      const analysisResults = await Promise.allSettled(
        inspected.map(async ({ project }) => {
          if (quotaSkipped.has(project.id)) return;
          if (
            project.checkStatus !== 'SUCCESS' ||
            project.pendingCommitCount < 1 ||
            !automation.autoChangeAnalysisEnabled
          ) {
            return;
          }
          await this.analyses.create(project.id);
        }),
      );
      const automationFailures = analysisResults.filter(
        (result) => result.status === 'rejected',
      ).length;
      const inspectionFailures = inspectionResults.filter(
        (result) => result.status === 'rejected',
      ).length;
      const skipped = projects.length - inspected.length - inspectionFailures;
      this.logger.log(
        `生产版本巡检完成：${inspected.length} 个已执行，${skipped} 个已关闭，${failed.length + inspectionFailures} 个失败，${automationFailures} 个自动分析触发失败，${quotaSkipped.size} 个按连续跳过设置跳过`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`生产版本巡检执行失败：${message}`);
    }
  }
}
