import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { AnalysesService } from '../analyses/analyses.service';
import { ProjectsService } from '../projects/projects.service';
import { AutomationPoliciesService } from './automation-policies.service';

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
      const projects = await this.projects.list();
      const automation = await this.policies.getConfig();
      const inspectionResults = await Promise.allSettled(
        projects.map(async (project) => {
          if (!automation.autoInspectionEnabled) return null;
          return {
            project: await this.projects.inspectVersion(project.id, 'SCHEDULED'),
          };
        }),
      );
      const inspected = inspectionResults.flatMap((result) =>
        result.status === 'fulfilled' && result.value ? [result.value] : [],
      );
      const failed = inspected.filter(
        ({ project }) => project.checkStatus === 'FAILED',
      );
      const analysisResults = await Promise.allSettled(
        inspected.map(async ({ project }) => {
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
        `生产版本巡检完成：${inspected.length} 个已执行，${skipped} 个已关闭，${failed.length + inspectionFailures} 个失败，${automationFailures} 个自动分析触发失败`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`生产版本巡检执行失败：${message}`);
    }
  }
}
