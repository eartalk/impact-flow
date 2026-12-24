import type {
  AnalysisTask,
  AnalysisContextSnapshot,
  AnalysisExecutionLog,
  AnalysisLogPage,
  AnalysisLogQuery,
  ChangeEvidence,
  ChangeUnit,
  ChangedFile,
  CommitSummary,
  RegressionPlan,
  RegressionFeedback,
} from '@impact-flow/contracts';

export const ANALYSIS_REPOSITORY = Symbol('ANALYSIS_REPOSITORY');

export interface AnalysisRepository {
  findAll(): Promise<AnalysisTask[]>;
  findById(id: string): Promise<AnalysisTask | null>;
  /** 应用启动时恢复未完成的基础分析任务 */
  findPendingForWorker(): Promise<AnalysisTask[]>;
  /** 原子抢占一条到期任务；支持多实例 SKIP LOCKED 与过期租约恢复。 */
  claimNextForWorker(workerId: string, leaseMs: number): Promise<AnalysisTask | null>;
  /** 失败后重新排队；达到最大次数时转为最终 FAILED。 */
  retryOrFail(
    id: string,
    workerId: string,
    errorMessage: string,
    nextAttemptAt: Date,
  ): Promise<'RETRY' | 'FAILED'>;
  updateProgress?(
    id: string,
    progress: {
      stage: NonNullable<AnalysisTask['progressStage']>;
      percent: number;
      message: string;
    },
    workerId?: string,
  ): Promise<void>;
  findActiveByProject(projectId: string): Promise<AnalysisTask | null>;
  listLogs(query: AnalysisLogQuery): Promise<AnalysisLogPage>;
  create(input: Omit<AnalysisTask, 'id' | 'createdAt'>): Promise<AnalysisTask>;
  markRunning(id: string): Promise<AnalysisTask>;
  complete(
    id: string,
    result: {
      commits: CommitSummary[];
      files: ChangedFile[];
      additions: number;
      deletions: number;
      riskLevel: AnalysisTask['riskLevel'];
      riskSummary: string;
      impactedModules: NonNullable<AnalysisTask['impactedModules']>;
      regressionSuggestions: NonNullable<AnalysisTask['regressionSuggestions']>;
      symbolSummary: string;
      symbolChanges: NonNullable<AnalysisTask['symbolChanges']>;
      symbolImpacts: NonNullable<AnalysisTask['symbolImpacts']>;
      changeEvidence: ChangeEvidence[];
      analysisContext: AnalysisContextSnapshot;
      changeUnits: ChangeUnit[];
      regressionPlan: RegressionPlan;
    },
    workerId?: string,
  ): Promise<AnalysisTask>;
  fail(id: string, errorMessage: string): Promise<AnalysisTask>;
  updateRegressionFeedback(id: string, feedback: RegressionFeedback[]): Promise<void>;
}
