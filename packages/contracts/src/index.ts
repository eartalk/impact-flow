export type AnalysisStatus =
  | 'READY'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'
  | 'NO_CHANGES'
  /** 尚未运行的 READY 任务被取消 */
  | 'CANCELLED';

export type AnalysisProgressStage =
  | 'QUEUED'
  | 'SYNCING_REPOSITORY'
  | 'CALCULATING_DIFF'
  | 'ANALYZING_SYMBOLS'
  | 'INTERPRETING_CHANGES'
  | 'EXPLORING_DEPENDENCIES'
  | 'RESOLVING_SCENARIOS'
  | 'PLANNING_REGRESSION'
  | 'SAVING_RESULT'
  | 'COMPLETED';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface AnalysisRepositorySnapshot {
  projectId: string;
  projectName: string;
  commit: string;
  role: 'CHANGED' | 'RELATED';
}

export type ChangeRelevanceClassification =
  | 'BUSINESS_RELEVANT'
  | 'TECHNICAL_VALIDATION'
  | 'IGNORED'
  | 'NEEDS_REVIEW';

export interface ChangeRelevanceDecision {
  filePath: string;
  classification: ChangeRelevanceClassification;
  rule: string;
  reason: string;
}

export interface ChangeRelevanceSummary {
  policyVersion: string;
  businessRelevant: number;
  technicalValidation: number;
  ignored: number;
  needsReview: number;
  decisions: ChangeRelevanceDecision[];
}

export type AiFileCoverageStatus =
  | 'FULL_EVIDENCE'
  | 'PARTIAL_EVIDENCE'
  | 'SUMMARY_ONLY'
  | 'FAILED';

export interface AiFileCoverage {
  filePath: string;
  status: AiFileCoverageStatus;
  batchIndexes: number[];
}

export interface AiBatchCoverage {
  index: number;
  status: 'SUCCESS' | 'FAILED';
  fileCount: number;
  symbolCount: number;
  impactCount: number;
  errorMessage?: string;
}

export interface AiAnalysisCoverage {
  strategy: 'BATCHED';
  complete: boolean;
  batchCount: number;
  succeededBatches: number;
  failedBatches: number;
  totalFiles: number;
  fullEvidenceFiles: number;
  partialEvidenceFiles: number;
  summaryOnlyFiles: number;
  failedFiles: number;
  totalSymbols: number;
  analyzedSymbols: number;
  totalImpacts: number;
  analyzedImpacts: number;
  files: AiFileCoverage[];
  batches: AiBatchCoverage[];
}

/** 一次分析使用的不可变输入版本。历史结果只能使用该快照解释。 */
export interface AnalysisContextSnapshot {
  baseCommit: string;
  targetCommit: string;
  repositories: AnalysisRepositorySnapshot[];
  analyzerVersion: string;
  capturedAt: string;
  relevance?: ChangeRelevanceSummary;
  /** 本次变更检索到的需求文档片段，只作为分析依据。 */
  requirements?: RequirementReference[];
}

export interface RequirementReference {
  documentId: string;
  title: string;
  url: string;
  excerpt: string;
}

export interface RequirementSourceStatus {
  id: string;
  provider: string;
  name: string;
  oauthUrl: string;
  status: string;
  connected: boolean;
  tools: Array<{ name: string; description: string }> | null;
  documentCount: number;
  lastError: string | null;
  lastSyncedAt: string | null;
  syncStatus: string;
  syncTotal: number;
  syncCompleted: number;
  syncMessage: string | null;
  syncStartedAt: string | null;
  syncFinishedAt: string | null;
  updatedAt: string | null;
}

export type ChangeKind =
  | 'BEHAVIOR'
  | 'CONTRACT'
  | 'VALIDATION'
  | 'DATA'
  | 'CONFIG'
  | 'REFACTOR'
  | 'UNKNOWN';

export interface ChangeUnit {
  id: string;
  symbolKey?: string;
  title: string;
  filePath: string;
  startLine?: number;
  changeType: 'ADDED' | 'MODIFIED' | 'DELETED';
  changeKind: ChangeKind;
  summary: string;
  riskLevel: RiskLevel;
  evidence: string[];
}

export interface ImpactModule {
  name: string;
  reason: string;
  fileCount: number;
  riskLevel: RiskLevel;
}

export interface RegressionSuggestion {
  title: string;
  scope: string;
  priority: 'P0' | 'P1' | 'P2';
  /** 回归对象类型；用于回答“具体要回归哪里”。 */
  targetType?: 'PAGE' | 'API' | 'JOB' | 'MODULE' | 'DATA' | 'CONFIG' | 'SYMBOL' | 'FILE';
  /** 该对象与本次代码变更之间的关系。 */
  impactRelation?: 'DIRECT' | 'UPSTREAM' | 'CROSS_REPOSITORY' | 'RELATED' | 'UNKNOWN';
  /** 静态分析对该范围的确认程度，而不是测试执行状态。 */
  coverageStatus?: 'CONFIRMED' | 'RECOMMENDED' | 'NEEDS_REVIEW';
  /** 面向产品和测试人员的业务域，例如“工地问题”“工期管理”。 */
  businessDomain?: string;
  /** 面向产品和测试人员的具体业务动作或场景。 */
  businessScenario?: string;
  terminal?: 'APP' | 'PC' | 'DECO' | 'WEB' | 'BACKEND';
  pageRoute?: string;
  pageModule?: string;
  /** 静态分析最终追踪到的业务边界类型。 */
  boundaryType?: 'HTTP' | 'PAGE' | 'JOB' | 'MESSAGE' | 'DATA' | 'TECHNICAL' | 'UNKNOWN';
  /** 调用关系本身的可信程度。 */
  technicalConfidence?: 'HIGH' | 'MEDIUM' | 'LOW';
  /** 业务命名和归属的可信程度。 */
  businessConfidence?: 'HIGH' | 'MEDIUM' | 'LOW';
  /** 被该业务范围覆盖的原始变更 Symbol，用于计算覆盖率。 */
  sourceSymbolKeys?: string[];
  /** 从原始变更到业务边界经过的 Symbol，用于跨候选识别同一调用关系。 */
  traceSymbolKeys?: string[];
  entryPoints?: string[];
  scenarios?: string[];
  steps?: string[];
  expectedResults?: string[];
  evidence?: string[];
  confidence?: 'HIGH' | 'MEDIUM' | 'LOW';
}

/** 面向测试人员的最终产物；每一项都必须说明回归原因和证据。 */
export interface RegressionTarget extends RegressionSuggestion {
  id: string;
  /** 从代码变更传播到业务结果的可读因果链。 */
  causalChain?: string[];
  reason: string;
  verificationPoints: string[];
  relatedTests: string[];
  automatedTestRecommendations?: AutomatedTestRecommendation[];
  /** 与 yqz-api-test 业务模块目录匹配到的业务模块。 */
  businessModules?: BusinessModuleReference[];
  /** 按 service + method + path 匹配到的接口级业务归属。 */
  businessApiMatches?: BusinessApiMatch[];
  /** 已确认归属到业务模块时，建议执行的自动化测试文件路径。 */
  automatedTestPaths?: string[];
}

export interface BusinessModuleReference {
  code: string;
  name: string;
  testPath: string;
}

export interface BusinessApiMatch {
  moduleCode: string;
  moduleName: string;
  service: string;
  method: string;
  path: string;
  purpose: string;
  status: string | null;
  testFiles: string[];
  scenarios: string[];
}

export interface AnalysisTestPlanModule {
  moduleCode: string;
  moduleName: string;
  testPath: string;
  testFiles: string[];
  apiEndpoints: string[];
  scenarios: string[];
  targetIds: string[];
  priority: 'P0' | 'P1' | 'P2';
  testCommand: string;
}

export interface AnalysisTestPlan {
  analysisId: string;
  modules: AnalysisTestPlanModule[];
}

/** 仅表示建议执行的接口自动化范围，不是平台内维护的测试用例。 */
export interface AutomatedTestRecommendation {
  id: string;
  title: string;
  kind: 'API';
  entryPoints: string[];
  reason: string;
  checks: string[];
  confidence: ConfidenceLevel;
}

export type RegressionFeedbackDecision = 'CONFIRMED' | 'EXCLUDED';

export interface RegressionFeedback {
  targetId: string;
  decision: RegressionFeedbackDecision;
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
}

export interface UpdateRegressionFeedbackInput {
  decision: RegressionFeedbackDecision | 'PENDING';
}

export interface RegressionPlan {
  version: number;
  summary: string;
  riskLevel: RiskLevel;
  targets: RegressionTarget[];
  unknowns: string[];
  generatedBy: 'STATIC' | 'STATIC_AND_AI';
  model: string | null;
  generatedAt: string;
  aiCoverage?: AiAnalysisCoverage;
}

export interface ChangeEvidence {
  filePath: string;
  oldPath: string | null;
  changeType: FileChangeType;
  patch: string;
  truncated: boolean;
}

export type AiAnalysisStatus = 'DISABLED' | 'RUNNING' | 'SUCCESS' | 'FAILED';

export interface AiAnalysisResult {
  status: AiAnalysisStatus;
  summary: string | null;
  riskLevel: RiskLevel | null;
  keyFindings: string[];
  regressionSuggestions: RegressionSuggestion[];
  model: string | null;
  analyzedAt: string | null;
  errorMessage: string | null;
  coverage?: AiAnalysisCoverage;
  tokenUsage?: {
    prompt: number;
    completion: number;
    total: number;
  };
}

export interface AiProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  apiFormat: 'OPENAI' | 'ANTHROPIC';
  enabled: boolean;
  isDefault: boolean;
  apiKeyMasked: string;
  timeoutMs: number;
  maxFiles: number;
  maxSymbols: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAiProviderConfigInput {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  apiFormat: 'OPENAI' | 'ANTHROPIC';
  enabled: boolean;
  isDefault: boolean;
  timeoutMs: number;
  maxFiles: number;
  maxSymbols: number;
}

export type UpdateAiProviderConfigInput = Partial<CreateAiProviderConfigInput>;

export interface AiProviderConnectionTest {
  success: boolean;
  message: string;
  model: string;
  latencyMs: number;
  checkedAt: string;
}

export interface PendingNotificationConfig {
  enabled: boolean;
  webhookConfigured: boolean;
  webhookMasked: string | null;
  updatedAt: string | null;
}

export interface UpdatePendingNotificationConfigInput {
  enabled: boolean;
  dingTalkWebhook?: string;
}

export interface PendingNotificationConnectionTest {
  success: boolean;
  message: string;
  checkedAt: string;
}

export type AutomationCode =
  | 'AUTO_VERSION_INSPECTION'
  | 'AUTO_CHANGE_ANALYSIS_AFTER_INSPECTION';

export interface AutomationConfig {
  autoInspectionEnabled: boolean;
  autoChangeAnalysisEnabled: boolean;
  updatedAt: string | null;
}

export interface UpdateAutomationConfigInput {
  autoInspectionEnabled: boolean;
  autoChangeAnalysisEnabled: boolean;
}

export type NotificationDeliveryStatus = 'SUCCESS' | 'FAILED';

export type NotificationChannel = 'DINGTALK';

export interface NotificationDeliveryLog {
  id: string;
  projectId: string;
  projectName: string | null;
  projectCode: string | null;
  targetCommit: string;
  shortCommit: string;
  channel: NotificationChannel;
  attempt: number;
  status: NotificationDeliveryStatus;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface NotificationDeliveryLogQuery {
  projectId?: string;
  status?: NotificationDeliveryStatus;
  page?: number;
  pageSize?: number;
}

export interface NotificationDeliveryLogPage {
  items: NotificationDeliveryLog[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type CodeSymbolKind =
  | 'CLASS'
  | 'METHOD'
  | 'FUNCTION'
  | 'INTERFACE'
  | 'TYPE'
  | 'PROPERTY';

export interface HttpRouteReference {
  method: string;
  path: string;
  role: 'SERVER' | 'CLIENT';
}

export interface CodeSymbolReference {
  key: string;
  name: string;
  qualifiedName: string;
  kind: CodeSymbolKind;
  filePath: string;
  startLine: number;
  endLine: number;
  projectId?: string;
  projectName?: string;
  httpRoutes?: HttpRouteReference[];
}

export interface SymbolChange extends CodeSymbolReference {
  changeType: 'ADDED' | 'MODIFIED' | 'DELETED';
  riskLevel: RiskLevel;
  reason: string;
}

export interface SymbolImpact {
  changedSymbolKey: string;
  impactedSymbol: CodeSymbolReference;
  depth: number;
  callChain: CodeSymbolReference[];
  reason: string;
}

export type FileChangeType = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U';

export interface ChangedFile {
  id?: string;
  path: string;
  oldPath: string | null;
  changeType: FileChangeType;
  additions: number;
  deletions: number;
}

export interface CommitSummary {
  sha: string;
  shortSha: string;
  author: string;
  subject: string;
  committedAt: string;
}

export interface Project {
  id: string;
  name: string;
  code: string;
  repositoryUrl: string;
  productionBranch: string;
  lastAnalyzedCommit: string | null;
  detectedCommit: string | null;
  previousDetectedCommit: string | null;
  /** 待检测合并数量；属性名为历史API兼容保留。 */
  pendingCommitCount: number;
  /** 待检测合并提交摘要；属性名为历史API兼容保留。 */
  pendingCommits?: CommitSummary[];
  lastCheckedAt: string | null;
  checkStatus: 'IDLE' | 'RUNNING' | 'SUCCESS' | 'FAILED';
  checkError: string | null;
  /** 连续跳过剩余次数的配额；0 表示不跳过，下次恢复人工确认。 */
  skipRemaining?: number;
  createdAt: string;
}

export type TriageDecision = 'REQUIRED' | 'REVIEW' | 'NOT_REQUIRED' | 'NO_CHANGES' | 'SKIPPED';

export interface AnalysisTriageResult {
  projectId: string;
  decision: TriageDecision;
  needsRegression: boolean;
  summary: string;
  reasons: string[];
  baseCommit: string | null;
  targetCommit: string | null;
  changedFileCount: number;
  counts: {
    businessRelevant: number;
    technicalValidation: number;
    ignored: number;
    needsReview: number;
  };
  affectedModules: BusinessModuleReference[];
  skipRemaining: number;
}

/** 删除服务前展示给用户的关联数据统计。 */
export interface ProjectDeletionImpact {
  projectId: string;
  projectName: string;
  analysisTaskCount: number;
  inspectionLogCount: number;
  notificationDeliveryCount: number;
  totalCount: number;
  requiresForce: boolean;
}

export type InspectionTrigger = 'SCHEDULED' | 'MANUAL';

export interface InspectionLog {
  id: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  triggerType: InspectionTrigger;
  status: 'RUNNING' | 'SUCCESS' | 'FAILED';
  detectedCommit: string | null;
  /** 本次巡检发现的待检测合并数量；属性名为历史API兼容保留。 */
  pendingCommitCount: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface InspectionLogQuery {
  page?: number;
  pageSize?: number;
  projectId?: string;
  status?: InspectionLog['status'];
  triggerType?: InspectionTrigger;
}

export interface InspectionLogPage {
  items: InspectionLog[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    success: number;
    failed: number;
    running: number;
  };
}

export interface VersionDetection {
  projectId: string;
  branch: string;
  baseCommit: string;
  targetCommit: string;
  baseSource: 'LAST_ANALYSIS' | 'FIRST_PARENT';
  hasChanges: boolean;
  detectedAt: string;
}

export interface AnalysisTask {
  id: string;
  projectId: string;
  projectName: string;
  baseCommit: string;
  targetCommit: string;
  /** false 表示显式区间分析，不推进项目“上次分析版本”基线。 */
  advanceBaseline?: boolean;
  status: AnalysisStatus;
  commitCount: number;
  changedFileCount: number;
  additions: number;
  deletions: number;
  errorMessage: string | null;
  riskLevel: RiskLevel | null;
  riskSummary: string | null;
  impactedModules?: ImpactModule[];
  regressionSuggestions?: RegressionSuggestion[];
  symbolSummary?: string | null;
  symbolChanges?: SymbolChange[];
  symbolImpacts?: SymbolImpact[];
  changeEvidence?: ChangeEvidence[];
  analysisContext?: AnalysisContextSnapshot | null;
  changeUnits?: ChangeUnit[];
  regressionPlan?: RegressionPlan | null;
  regressionFeedback?: RegressionFeedback[];
  commits?: CommitSummary[];
  files?: ChangedFile[];
  createdAt: string;
  finishedAt: string | null;
  attemptCount?: number;
  maxAttempts?: number;
  nextAttemptAt?: string | null;
  progressStage?: AnalysisProgressStage;
  progressPercent?: number;
  progressMessage?: string | null;
  progressUpdatedAt?: string | null;
  startedAt?: string | null;
}

export type AnalysisLogType = 'CHANGE_ANALYSIS';

export type AnalysisLogStatus = AnalysisStatus;

export interface AnalysisExecutionLog {
  id: string;
  analysisId: string;
  projectId: string;
  projectName: string;
  type: AnalysisLogType;
  status: AnalysisStatus;
  baseCommit: string;
  targetCommit: string;
  model: string | null;
  errorMessage: string | null;
  tokenUsage: AiAnalysisResult['tokenUsage'] | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  attemptCount?: number;
  maxAttempts?: number;
  progressStage?: AnalysisProgressStage;
  attempt?: number;
}

export interface AnalysisLogQuery {
  type: AnalysisLogType;
  projectId?: string;
  status?: AnalysisLogStatus;
  page?: number;
  pageSize?: number;
}

export interface AnalysisLogPage {
  items: AnalysisExecutionLog[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RepositoryConnectionTest {
  success: boolean;
  message: string;
  branch: string;
  remoteCommit: string | null;
  checkedAt: string;
}

export interface CreateProjectInput {
  name: string;
  code: string;
  repositoryUrl: string;
  productionBranch: string;
}

export type UpdateProjectInput = Partial<CreateProjectInput>;

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  status: 'ACTIVE' | 'DISABLED';
  role: 'ADMIN' | 'MEMBER';
}

export interface AuthSession {
  user: AuthUser;
}

export interface BootstrapStatus {
  required: boolean;
}

export interface BootstrapInput {
  username: string;
  password: string;
  displayName: string;
}

export interface LoginInput {
  username: string;
  password: string;
}

export interface AuditLog {
  id: string;
  operatorId: string | null;
  operatorName: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  /** 脱敏后的变更摘要，不包含密码、令牌或完整密钥 */
  detail: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface AuditLogQuery {
  action?: string;
  operatorId?: string;
  resourceType?: string;
  /** ISO 时间，含起始与结束 */
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditLogPage {
  items: AuditLog[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface QualityReport {
  generatedAt: string;
  windowDays: number | null;
  analyses: {
    total: number;
    byStatus: Record<string, number>;
    byRiskLevel: Record<string, number>;
    successRate: number | null;
    avgDurationMs: number | null;
    p95DurationMs: number | null;
    totalAttempts: number;
  };
  regressionTargets: {
    total: number;
    averagePerAnalysis: number | null;
    byPriority: Record<string, number>;
    byConfidence: Record<string, number>;
    byCoverageStatus: Record<string, number>;
    feedback: {
      confirmed: number;
      excluded: number;
      pending: number;
      decisionRate: number | null;
    };
  };
  businessAttribution: {
    targetsWithBusinessModules: number;
    attributionRate: number | null;
    targetsWithAutomatedTests: number;
    testCoverageRate: number | null;
    byModule: Record<string, number>;
  };
  inspections: {
    total: number;
    byStatus: Record<string, number>;
    successRate: number | null;
    topErrors: Array<{ message: string | null; count: number }>;
  };
  projects: {
    total: number;
    byCheckStatus: Record<string, number>;
    failing: Array<{
      code: string;
      lastCheckedAt: string | null;
      error: string | null;
    }>;
  };
}
