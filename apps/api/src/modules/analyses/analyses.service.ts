import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ANALYSIS_REPOSITORY,
  type AnalysisRepository,
} from '../../core/ports/analysis.repository';
import {
  PROJECT_REPOSITORY,
  type ProjectRepository,
} from '../../core/ports/project.repository';
import { GIT_GATEWAY, type GitGateway } from '../../core/ports/git.gateway';
import { ChangeImpactAnalyzer } from '../../core/services/change-impact.analyzer';
import {
  SYMBOL_ANALYZER_GATEWAY,
  type SymbolAnalyzerGateway,
} from '../../core/ports/symbol-analyzer.gateway';
import {
  AI_ANALYZER_GATEWAY,
  type AiAnalyzerGateway,
} from '../../core/ports/ai-analyzer.gateway';
import type {
  AuthUser,
  RegressionFeedback,
  UpdateRegressionFeedbackInput,
} from '@impact-flow/contracts';
import { ChangeInterpreter } from '../../core/services/change-interpreter';
import { RegressionPlanner } from '../../core/services/regression-planner';
import { ChangeRelevancePolicy } from '../../core/services/change-relevance.policy';
import {
  buildAnalysisTestPlan,
  enrichRegressionPlan,
  matchBusinessModulesByPaths,
} from '../../core/services/business-catalog';
import { RequirementSourcesService } from '../requirement-sources/requirement-sources.service';
import type { RequirementReference } from '@impact-flow/contracts';

@Injectable()
export class AnalysesService {
  private readonly logger = new Logger(AnalysesService.name);
  private readonly impactAnalyzer = new ChangeImpactAnalyzer();
  private readonly changeInterpreter = new ChangeInterpreter();
  private readonly regressionPlanner = new RegressionPlanner();
  private readonly relevancePolicy = new ChangeRelevancePolicy();

  constructor(
    @Inject(ANALYSIS_REPOSITORY)
    private readonly analyses: AnalysisRepository,
    @Inject(PROJECT_REPOSITORY)
    private readonly projects: ProjectRepository,
    @Inject(GIT_GATEWAY)
    private readonly git: GitGateway,
    @Inject(SYMBOL_ANALYZER_GATEWAY)
    private readonly symbols: SymbolAnalyzerGateway,
    @Inject(AI_ANALYZER_GATEWAY)
    private readonly aiAnalyzer: AiAnalyzerGateway,
    @Optional()
    private readonly requirementSources?: RequirementSourcesService,
  ) {}

  list() {
    return this.analyses.findAll();
  }

  async listLogs(query: import('@impact-flow/contracts').AnalysisLogQuery) {
    if (query.projectId && !(await this.projects.findById(query.projectId))) {
      throw new NotFoundException('项目不存在');
    }
    return this.analyses.listLogs(query);
  }

  async get(id: string) {
    const task = await this.analyses.findById(id);
    if (!task) throw new NotFoundException('分析任务不存在');
    return task;
  }

  async getTestPlan(id: string) {
    const task = await this.get(id);
    return buildAnalysisTestPlan(task);
  }

  async updateRegressionFeedback(
    id: string,
    targetId: string,
    input: UpdateRegressionFeedbackInput,
    user: AuthUser,
  ) {
    const task = await this.get(id);
    if (task.status !== 'SUCCESS' || !task.regressionPlan) {
      throw new BadRequestException('分析尚未生成可确认的回归计划');
    }
    if (!task.regressionPlan.targets.some((target) => target.id === targetId)) {
      throw new NotFoundException('回归目标不存在');
    }
    const feedback = (task.regressionFeedback ?? []).filter(
      (item) => item.targetId !== targetId,
    );
    if (input.decision !== 'PENDING') {
      feedback.push({
        targetId,
        decision: input.decision,
        updatedBy: user.id,
        updatedByName: user.displayName,
        updatedAt: new Date().toISOString(),
      } satisfies RegressionFeedback);
    }
    await this.analyses.updateRegressionFeedback(id, feedback);
    return { ...task, regressionFeedback: feedback };
  }

  async create(projectId: string) {
    const project = await this.projects.findById(projectId);
    if (!project) throw new NotFoundException('项目不存在');

    const activeTask = await this.analyses.findActiveByProject(projectId);
    if (activeTask) return activeTask;

    const targetCommit = project.detectedCommit;
    const baseCommit =
      project.lastAnalyzedCommit ?? project.previousDetectedCommit;
    if (!targetCommit || !baseCommit) {
      throw new BadRequestException('请先完成生产分支巡检，再开始检测');
    }

    const hasChanges = targetCommit !== baseCommit;
    const task = await this.analyses.create({
      projectId,
      projectName: project.name,
      baseCommit,
      targetCommit,
      advanceBaseline: true,
      status: hasChanges ? 'READY' : 'NO_CHANGES',
      commitCount: 0,
      changedFileCount: 0,
      additions: 0,
      deletions: 0,
      errorMessage: null,
      riskLevel: null,
      riskSummary: null,
      impactedModules: [],
      regressionSuggestions: [],
      symbolSummary: null,
      symbolChanges: [],
      symbolImpacts: [],
      finishedAt: hasChanges ? null : new Date().toISOString(),
    });

    if (hasChanges) this.enqueue(task.id);
    return task;
  }

  async rerun(id: string) {
    const source = await this.analyses.findById(id);
    if (!source) throw new NotFoundException('分析任务不存在');

    const project = await this.projects.findById(source.projectId);
    if (!project) throw new NotFoundException('项目不存在');

    const activeTask = await this.analyses.findActiveByProject(
      source.projectId,
    );
    if (activeTask) return activeTask;

    const task = await this.analyses.create({
      projectId: source.projectId,
      projectName: project.name,
      baseCommit: source.baseCommit,
      targetCommit: source.targetCommit,
      advanceBaseline: source.advanceBaseline !== false,
      status: 'READY',
      commitCount: 0,
      changedFileCount: 0,
      additions: 0,
      deletions: 0,
      errorMessage: null,
      riskLevel: null,
      riskSummary: null,
      impactedModules: [],
      regressionSuggestions: [],
      symbolSummary: null,
      symbolChanges: [],
      symbolImpacts: [],
      finishedAt: null,
    });

    this.enqueue(task.id);
    return task;
  }

  /**
   * 显式 base/target commit 区间分析，用于 PR / CI。
   * 该任务不回写项目的 last_analyzed_commit / detected_commit，避免影响正常生产基线。
   */
  async createRange(projectId: string, baseCommit: string, targetCommit: string) {
    const base = baseCommit.trim();
    const target = targetCommit.trim();
    if (!/^[0-9a-f]{7,64}$/i.test(base) || !/^[0-9a-f]{7,64}$/i.test(target)) {
      throw new BadRequestException('baseCommit 和 targetCommit 必须是 7-64 位提交 SHA');
    }
    if (base === target) {
      throw new BadRequestException('baseCommit 和 targetCommit 不能相同');
    }
    const project = await this.projects.findById(projectId);
    if (!project) throw new NotFoundException('项目不存在');

    const activeTask = await this.analyses.findActiveByProject(projectId);
    if (activeTask) {
      if (activeTask.baseCommit === base && activeTask.targetCommit === target) {
        return activeTask;
      }
      throw new ConflictException('该项目已有进行中的分析任务');
    }

    const task = await this.analyses.create({
      projectId,
      projectName: project.name,
      baseCommit: base,
      targetCommit: target,
      advanceBaseline: false,
      status: 'READY',
      commitCount: 0,
      changedFileCount: 0,
      additions: 0,
      deletions: 0,
      errorMessage: null,
      riskLevel: null,
      riskSummary: null,
      impactedModules: [],
      regressionSuggestions: [],
      symbolSummary: null,
      symbolChanges: [],
      symbolImpacts: [],
      finishedAt: null,
    });
    this.enqueue(task.id);
    return task;
  }

  private enqueue(taskId: string) {
    // 基础分析由持久化 Worker 轮询并原子抢占；保留入口便于旧调用方兼容。
    void taskId;
  }

  private process(taskId: string) {
    return this.processClaimed(taskId);
  }

  async processClaimed(taskId: string, workerId?: string) {
    const task = await this.analyses.findById(taskId);
    if (!task || !['READY', 'RUNNING'].includes(task.status)) return;
    const project = await this.projects.findById(task.projectId);
    if (!project) {
      const error = new Error('项目不存在或已被删除');
      if (workerId) throw error;
      await this.analyses.fail(taskId, error.message);
      return;
    }

    if (!workerId) await this.analyses.markRunning(taskId);
    try {
      await this.updateProgress(task.id, 'SYNCING_REPOSITORY', 15, '正在同步远程代码仓库', workerId);
      const result = await this.git.analyzeRange({
        projectId: project.id,
        repositoryUrl: project.repositoryUrl,
        productionBranch: project.productionBranch,
        baseCommit: task.baseCommit,
        targetCommit: task.targetCommit,
        onRepositoryReady: () =>
          this.updateProgress(
            task.id,
            'CALCULATING_DIFF',
            35,
            '代码仓库已就绪，正在计算版本差异',
            workerId,
          ),
        });
      const relevance = this.relevancePolicy.evaluate(result.files);
      const analysisPaths = new Set(
        relevance.analysisFiles.flatMap((file) => [file.path, file.oldPath])
          .filter((path): path is string => Boolean(path))
          .map((path) => this.normalizePath(path)),
      );
      const analysisEvidence = result.changeEvidence.filter((evidence) =>
        analysisPaths.has(this.normalizePath(evidence.filePath)) ||
        (evidence.oldPath && analysisPaths.has(this.normalizePath(evidence.oldPath))),
      );
      const analysisAdditions = relevance.analysisFiles.reduce((total, file) => total + file.additions, 0);
      const analysisDeletions = relevance.analysisFiles.reduce((total, file) => total + file.deletions, 0);
      const relatedProjects = (await this.projects.findAll())
        .filter((item) => item.id !== project.id && item.detectedCommit);
      const relatedRepositories = relatedProjects.map((item) => ({
        projectId: item.id,
        projectName: item.name,
        targetCommit: item.detectedCommit!,
      }));
      let symbolAnalysis;
      if (!relevance.analysisFiles.length) {
        symbolAnalysis = {
          symbolSummary: '变更相关性过滤后没有需要执行 Symbol 分析的业务文件',
          symbolChanges: [],
          symbolImpacts: [],
        };
      } else try {
        await this.updateProgress(task.id, 'ANALYZING_SYMBOLS', 55, '正在分析 Symbol 变更与调用链', workerId);
        symbolAnalysis = await this.symbols.analyzeRange({
          projectId: project.id,
          projectName: project.name,
          baseCommit: task.baseCommit,
          targetCommit: task.targetCommit,
          includePaths: [...analysisPaths],
          relatedRepositories,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Symbol analysis skipped for task ${task.id}: ${message}`);
        symbolAnalysis = {
          symbolSummary: `TypeScript Symbol 分析未完成：${message}`.slice(0, 1000),
          symbolChanges: [],
          symbolImpacts: [],
        };
      }
      await this.updateProgress(task.id, 'INTERPRETING_CHANGES', 66, '正在理解每项代码变更的语义', workerId);
      const changeUnits = this.changeInterpreter.interpret(
        symbolAnalysis.symbolChanges,
        relevance.analysisFiles,
      );
      const analysisContext = {
        baseCommit: task.baseCommit,
        targetCommit: task.targetCommit,
        repositories: [
          {
            projectId: project.id,
            projectName: project.name,
            commit: task.targetCommit,
            role: 'CHANGED' as const,
          },
          ...relatedProjects.map((item) => ({
            projectId: item.id,
            projectName: item.name,
            commit: item.detectedCommit!,
            role: 'RELATED' as const,
          })),
        ],
        analyzerVersion: 'regression-intelligence-v2',
        capturedAt: new Date().toISOString(),
        relevance: relevance.summary,
      };
      let requirementContext: RequirementReference[] = [];
      if (relevance.analysisFiles.length && this.requirementSources) {
        const moduleNames = matchBusinessModulesByPaths(
          relevance.analysisFiles.map((file) => file.path),
        ).map((module) => module.name);
        try {
          requirementContext = await this.requirementSources.retrieveRequirementContext([
            ...moduleNames,
            ...result.commits.slice(0, 10).map((commit) => commit.subject),
            ...relevance.analysisFiles.slice(0, 30).map((file) => file.path.split('/').pop() ?? file.path),
          ]);
        } catch (error) {
          this.logger.warn(`需求文档检索跳过：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      const analysisContextWithRequirements = {
        ...analysisContext,
        requirements: requirementContext,
      };
      this.logger.log(
        `需求文档上下文：${requirementContext.length} 篇（需求源服务${this.requirementSources ? '已注入' : '未注入'}，变更文件 ${relevance.analysisFiles.length} 个）`,
      );
      await this.updateProgress(task.id, 'EXPLORING_DEPENDENCIES', 74, '正在沿调用链查找业务入口与关联测试', workerId);
      const impact = relevance.analysisFiles.length
        ? this.impactAnalyzer.analyze({
            files: relevance.analysisFiles,
            additions: analysisAdditions,
            deletions: analysisDeletions,
            ...symbolAnalysis,
          })
        : {
            riskLevel: 'LOW' as const,
            riskSummary: '',
            impactedModules: [],
            regressionSuggestions: [],
          };
      const impactSummary = this.relevanceSummary(
        impact.riskSummary,
        relevance.summary,
      );
      await this.updateProgress(task.id, 'RESOLVING_SCENARIOS', 82, '正在把技术影响翻译为可回归的业务场景', workerId);
      let aiAnalysis = null;
      if (relevance.analysisFiles.length) try {
        aiAnalysis = await this.aiAnalyzer.analyze({
          projectName: project.name,
          baseCommit: task.baseCommit,
          targetCommit: task.targetCommit,
          commits: result.commits,
          files: relevance.analysisFiles,
          additions: analysisAdditions,
          deletions: analysisDeletions,
          changeEvidence: analysisEvidence,
          analysisContext: analysisContextWithRequirements,
          requirementContext,
          changeUnits,
          ruleAnalysis: {
            riskLevel: impact.riskLevel,
            riskSummary: impactSummary,
            impactedModules: impact.impactedModules,
            regressionSuggestions: impact.regressionSuggestions,
          },
          symbolAnalysis,
        });
      } catch (error) {
        this.logger.warn(
          `AI regression enrichment skipped for task ${task.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await this.updateProgress(task.id, 'PLANNING_REGRESSION', 88, '正在生成按优先级排序的回归清单', workerId);
      const regressionPlan = enrichRegressionPlan(this.regressionPlanner.plan({
        summary: impactSummary,
        riskLevel: impact.riskLevel,
        changeUnits,
        ruleSuggestions: [
          ...impact.regressionSuggestions,
          ...relevance.technicalSuggestions,
        ],
        aiAnalysis,
      }));
      await this.updateProgress(task.id, 'SAVING_RESULT', 90, '分析已完成，正在保存结果', workerId);
      const completed = await this.analyses.complete(task.id, {
        ...result,
        ...impact,
        riskSummary: impactSummary,
        regressionSuggestions: regressionPlan.targets,
        ...symbolAnalysis,
        changeEvidence: analysisEvidence,
        analysisContext: analysisContextWithRequirements,
        changeUnits,
        regressionPlan,
      }, workerId);
      // 租约已超时或被其他 Worker 接管时，迟到结果不得推进项目基线。
      if (completed.status !== 'SUCCESS') return;
      if (task.advanceBaseline === false) {
        this.logger.log(
          `分析任务 ${task.id} 为显式区间分析，不推进项目基线`,
        );
      } else {
        await this.projects.updateLastAnalyzedCommit(
          project.id,
          task.targetCommit,
        );
      }
      this.logger.log(`分析任务 ${task.id} 执行完成`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (workerId) throw error;
      await this.analyses.fail(task.id, message);
      this.logger.error(`分析任务 ${task.id} 执行失败：${message}`);
    }
  }

  private relevanceSummary(
    impactSummary: string,
    relevance: import('@impact-flow/contracts').ChangeRelevanceSummary,
  ) {
    const analyzed = relevance.businessRelevant + relevance.needsReview;
    if (!analyzed && !relevance.technicalValidation) {
      return `本次仅包含 ${relevance.ignored} 个文档、生成文件或开发辅助文件，无需业务回归。`;
    }
    if (!analyzed) {
      return `本次未发现业务运行代码变化；${relevance.technicalValidation} 个文件需要完成技术验证，${relevance.ignored} 个文件已忽略。`;
    }
    const details = [
      relevance.ignored ? `忽略 ${relevance.ignored} 个非运行时文件` : null,
      relevance.technicalValidation ? `${relevance.technicalValidation} 个文件转为技术验证` : null,
      relevance.needsReview ? `${relevance.needsReview} 个未知文件保守纳入分析` : null,
    ].filter(Boolean);
    return details.length ? `${impactSummary}（${details.join('，')}）` : impactSummary;
  }

  private normalizePath(path: string) {
    return path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  }

  private async updateProgress(
    taskId: string,
    stage: NonNullable<import('@impact-flow/contracts').AnalysisTask['progressStage']>,
    percent: number,
    message: string,
    workerId?: string,
  ) {
    await this.analyses.updateProgress?.(
      taskId,
      { stage, percent, message },
      workerId,
    );
  }
}
