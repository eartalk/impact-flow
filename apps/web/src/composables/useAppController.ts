import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import type {
  AnalysisTask,
  AnalysisTriageResult,
  AnalysisExecutionLog,
  AutomationConfig,
  AiProviderConfig,
  AiProviderConnectionTest,
  CodeSymbolKind,
  CreateProjectInput,
  CreateAiProviderConfigInput,
  InspectionLog,
  InspectionLogQuery,
  NotificationDeliveryLog,
  PendingNotificationConfig,
  Project,
  RepositoryConnectionTest,
} from "@impact-flow/contracts";
import { api } from "../api";
import { useAuthSession } from "./useAuthSession";

function notifyError(error: unknown, fallback: string) {
  ElMessage.error(error instanceof Error ? error.message : fallback);
}

export function useAppController() {

const projects = ref<Project[]>([]);
const analyses = ref<AnalysisTask[]>([]);
const loading = ref(false);
const dialogVisible = ref(false);
type LogsTab = "CHANGE_ANALYSIS" | "NOTIFICATION";

const LOGS_PAGE_SIZE = 10;

type ActiveView = "analysis" | "services" | "base-config" | "logs" | "quality" | "requirements";

const activeView = ref<ActiveView>("analysis");
const editingProjectId = ref<string | null>(null);
const savingProject = ref(false);
const detectingProjectId = ref<string | null>(null);
const skippingProjectId = ref<string | null>(null);
const rerunningProjectId = ref<string | null>(null);
const testingConnectionId = ref<string | null>(null);
const connectionResults = ref<Record<string, RepositoryConnectionTest>>({});
const detailLoadingProjectId = ref<string | null>(null);
const checkingAll = ref(false);
const inspectionLogVisible = ref(false);
const inspectionLogLoading = ref(false);
const inspectionLogs = ref<InspectionLog[]>([]);
const inspectionLogTotal = ref(0);
const inspectionLogPage = ref(1);
const inspectionLogTotalPages = ref(1);
const inspectionLogFilters = reactive<{
  projectId: string;
  status: "" | NonNullable<InspectionLogQuery["status"]>;
  triggerType: "" | NonNullable<InspectionLogQuery["triggerType"]>;
}>({ projectId: "", status: "", triggerType: "" });
const logsTab = ref<LogsTab>("CHANGE_ANALYSIS");
const logsLoading = ref(false);
const logsProjectId = ref("");
const logsStatus = ref("");
const logsPage = ref(1);
const logsTotal = ref(0);
const logsTotalPages = ref(1);
const analysisLogs = ref<AnalysisExecutionLog[]>([]);
const deliveryLogs = ref<NotificationDeliveryLog[]>([]);
const expandedProjectIds = ref<string[]>([]);
const analysisDetails = ref<Record<string, AnalysisTask>>({});
const analysisPollingError = ref<string | null>(null);
const analysisPollingFailedAt = ref<string | null>(null);
const analysisPolling = ref(false);
const expandedDetailSections = ref<string[]>([]);
const aiConfigs = ref<AiProviderConfig[]>([]);
const aiConfigLoading = ref(false);
const aiConfigDialogVisible = ref(false);
const editingAiConfigId = ref<string | null>(null);
const savingAiConfig = ref(false);
const testingAiConfigId = ref<string | null>(null);
const aiConnectionResults = ref<Record<string, AiProviderConnectionTest>>({});
const pendingNotificationConfig = ref<PendingNotificationConfig | null>(null);
const pendingNotificationLoading = ref(false);
const savingPendingNotification = ref(false);
const testingPendingNotification = ref(false);
const automationConfig = ref<AutomationConfig | null>(null);
const automationConfigLoading = ref(false);
const savingAutomationConfig = ref(false);
let projectRefreshTimer: ReturnType<typeof setInterval> | undefined;
let analysisPollTimer: ReturnType<typeof setInterval> | undefined;
let analysisPollInFlight = false;

const form = reactive<CreateProjectInput>({
  name: "",
  code: "",
  repositoryUrl: "",
  productionBranch: "production",
});

const aiForm = reactive<CreateAiProviderConfigInput>({
  name: "",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "",
  apiFormat: "OPENAI",
  enabled: true,
  isDefault: false,
  timeoutMs: 90000,
  maxFiles: 80,
  maxSymbols: 50,
});

const pendingNotificationForm = reactive({
  enabled: false,
  dingTalkWebhook: "",
});

const automationForm = reactive({
  autoInspectionEnabled: true,
  autoChangeAnalysisEnabled: false,
});


const {
  authLoading,
  authSubmitting,
  bootstrapRequired,
  currentSession,
  loginForm,
  bootstrapForm,
  initializeAuth,
  submitAuth,
  logout,
} = useAuthSession({
  loadData: () => loadData(),
  startBackgroundTasks,
  stopBackgroundTasks,
  resetState,
  notifyError,
});

const isAdmin = computed(() => currentSession.value?.user.role === "ADMIN");

function startBackgroundTasks() {
  if (!projectRefreshTimer) {
    projectRefreshTimer = setInterval(async () => {
      try {
        projects.value = await api.listProjects();
      } catch {
        // 后台静默刷新失败时保留当前页面数据。
      }
    }, 30_000);
  }
  if (!analysisPollTimer) {
    analysisPollTimer = setInterval(() => void pollActiveAnalyses(), 2_000);
  }
}

function stopBackgroundTasks() {
  if (projectRefreshTimer) clearInterval(projectRefreshTimer);
  if (analysisPollTimer) clearInterval(analysisPollTimer);
  projectRefreshTimer = undefined;
  analysisPollTimer = undefined;
}

function resetState() {
  stopBackgroundTasks();
  projects.value = [];
  analyses.value = [];
  analysisDetails.value = {};
  analysisPollingError.value = null;
  analysisPollingFailedAt.value = null;
  analysisPolling.value = false;
  expandedProjectIds.value = [];
  expandedDetailSections.value = [];
  connectionResults.value = {};
  detectingProjectId.value = null;
  rerunningProjectId.value = null;
  testingConnectionId.value = null;
  detailLoadingProjectId.value = null;
  inspectionLogs.value = [];
  inspectionLogTotal.value = 0;
  inspectionLogPage.value = 1;
  inspectionLogTotalPages.value = 1;
  inspectionLogVisible.value = false;
  analysisLogs.value = [];
  deliveryLogs.value = [];
  logsProjectId.value = "";
  logsStatus.value = "";
  logsPage.value = 1;
  logsTotal.value = 0;
  logsTotalPages.value = 1;
  aiConfigs.value = [];
  aiConnectionResults.value = {};
  aiConfigDialogVisible.value = false;
  pendingNotificationConfig.value = null;
  automationConfig.value = null;
}

const latestAnalysisByProject = computed(() => {
  const result = new Map<string, AnalysisTask>();
  for (const task of analyses.value) {
    if (!result.has(task.projectId)) result.set(task.projectId, task);
  }
  return result;
});

const shortCommit = (commit: string | null | undefined) =>
  commit ? commit.slice(0, 8) : "尚未记录";

async function loadData() {
  loading.value = true;
  try {
    [projects.value, analyses.value] = await Promise.all([
      api.listProjects(),
      api.listAnalyses(),
    ]);
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    loading.value = false;
  }
}

async function loadAiConfigs() {
  aiConfigLoading.value = true;
  try {
    aiConfigs.value = await api.listAiConfigs();
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    aiConfigLoading.value = false;
  }
}

async function loadPendingNotificationConfig() {
  pendingNotificationLoading.value = true;
  try {
    const config = await api.getPendingNotificationConfig();
    pendingNotificationConfig.value = config;
    pendingNotificationForm.enabled = config.enabled;
    pendingNotificationForm.dingTalkWebhook = "";
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    pendingNotificationLoading.value = false;
  }
}

async function loadAutomationConfig() {
  automationConfigLoading.value = true;
  try {
    const config = await api.getAutomationConfig();
    automationConfig.value = config;
    automationForm.autoInspectionEnabled = config.autoInspectionEnabled;
    automationForm.autoChangeAnalysisEnabled =
      config.autoChangeAnalysisEnabled;
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    automationConfigLoading.value = false;
  }
}

function setAutoInspection(enabled: boolean) {
  automationForm.autoInspectionEnabled = enabled;
  if (!enabled) {
    automationForm.autoChangeAnalysisEnabled = false;
  }
}

function setAutoChangeAnalysis(enabled: boolean) {
  automationForm.autoChangeAnalysisEnabled = enabled;
  if (enabled) automationForm.autoInspectionEnabled = true;
}

async function saveAutomationConfig() {
  savingAutomationConfig.value = true;
  try {
    const config = await api.updateAutomationConfig({ ...automationForm });
    automationConfig.value = config;
    automationForm.autoInspectionEnabled = config.autoInspectionEnabled;
    automationForm.autoChangeAnalysisEnabled =
      config.autoChangeAnalysisEnabled;
    ElMessage.success('自动化流程配置已保存');
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    savingAutomationConfig.value = false;
  }
}

function openBaseConfigView() {
  activeView.value = "base-config";
  void Promise.all([
    loadAiConfigs(),
    loadAutomationConfig(),
    loadPendingNotificationConfig(),
  ]);
}

function openLogsView(tab: LogsTab = logsTab.value, projectId = "") {
  activeView.value = "logs";
  logsTab.value = tab;
  logsProjectId.value = projectId;
  logsStatus.value = "";
  void loadLogs(true);
}

async function loadLogs(resetPage = false) {
  if (resetPage) logsPage.value = 1;
  logsLoading.value = true;
  try {
    if (logsTab.value === "NOTIFICATION") {
      const result = await api.listNotificationDeliveryLogs({
        page: logsPage.value,
        pageSize: LOGS_PAGE_SIZE,
        projectId: logsProjectId.value || undefined,
        status: (logsStatus.value || undefined) as
          | NotificationDeliveryLog["status"]
          | undefined,
      });
      deliveryLogs.value = result.items;
      logsTotal.value = result.total;
      logsTotalPages.value = result.totalPages;
    } else {
      const result = await api.listAnalysisLogs({
        type: logsTab.value,
        page: logsPage.value,
        pageSize: LOGS_PAGE_SIZE,
        projectId: logsProjectId.value || undefined,
        status: (logsStatus.value || undefined) as
          | AnalysisExecutionLog["status"]
          | undefined,
      });
      analysisLogs.value = result.items;
      logsTotal.value = result.total;
      logsTotalPages.value = result.totalPages;
    }
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    logsLoading.value = false;
  }
}

function changeLogsTab(tab: LogsTab) {
  if (logsTab.value === tab) return;
  logsTab.value = tab;
  // 各 tab 的状态取值不同，切换时清空避免无效筛选
  logsStatus.value = "";
  void loadLogs(true);
}

function onLogsFilterChange() {
  void loadLogs(true);
}

function changeLogsPage(page: number) {
  if (page < 1 || page > logsTotalPages.value) return;
  logsPage.value = page;
  void loadLogs();
}

const LOGS_STATUS_OPTIONS: Record<LogsTab, Array<{ value: string; label: string }>> = {
  CHANGE_ANALYSIS: [
    { value: "SUCCESS", label: "成功" },
    { value: "FAILED", label: "失败" },
    { value: "RUNNING", label: "执行中" },
    { value: "READY", label: "等待执行" },
    { value: "NO_CHANGES", label: "无变更" },
  ],
  NOTIFICATION: [
    { value: "SUCCESS", label: "成功" },
    { value: "FAILED", label: "失败" },
  ],
};

const logsStatusOptions = computed(() => LOGS_STATUS_OPTIONS[logsTab.value]);

async function savePendingNotificationConfig() {
  savingPendingNotification.value = true;
  try {
    const webhook = pendingNotificationForm.dingTalkWebhook.trim();
    const config = await api.updatePendingNotificationConfig({
      enabled: pendingNotificationForm.enabled,
      ...(webhook ? { dingTalkWebhook: webhook } : {}),
    });
    pendingNotificationConfig.value = config;
    pendingNotificationForm.dingTalkWebhook = "";
    ElMessage.success("待检测通知配置已保存");
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    savingPendingNotification.value = false;
  }
}

async function testPendingNotification() {
  if (pendingNotificationForm.dingTalkWebhook.trim()) {
    ElMessage.warning("Webhook 有修改，请先保存后再测试");
    return;
  }
  testingPendingNotification.value = true;
  try {
    const result = await api.testPendingNotification();
    ElMessage.success(result.message);
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    testingPendingNotification.value = false;
  }
}

function resetAiForm() {
  Object.assign(aiForm, {
    name: "",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "",
    apiFormat: "OPENAI",
    enabled: true,
    isDefault: !aiConfigs.value.length,
    timeoutMs: 90000,
    maxFiles: 80,
    maxSymbols: 50,
  });
}

function openCreateAiConfig() {
  editingAiConfigId.value = null;
  resetAiForm();
  aiConfigDialogVisible.value = true;
}

function openEditAiConfig(config: AiProviderConfig) {
  editingAiConfigId.value = config.id;
  Object.assign(aiForm, {
    name: config.name,
    baseUrl: config.baseUrl,
    apiKey: "",
    model: config.model,
    apiFormat: config.apiFormat,
    enabled: config.enabled,
    isDefault: config.isDefault,
    timeoutMs: config.timeoutMs,
    maxFiles: config.maxFiles,
    maxSymbols: config.maxSymbols,
  });
  aiConfigDialogVisible.value = true;
}

async function saveAiConfig() {
  if (!aiForm.name.trim() || !aiForm.baseUrl.trim() || !aiForm.model.trim()) {
    ElMessage.warning("请填写配置名称、API 地址和模型名称");
    return;
  }
  if (!editingAiConfigId.value && !aiForm.apiKey.trim()) {
    ElMessage.warning("请填写 API Key");
    return;
  }
  savingAiConfig.value = true;
  try {
    if (editingAiConfigId.value) {
      const { apiKey, ...input } = aiForm;
      await api.updateAiConfig(editingAiConfigId.value, {
        ...input,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
    } else {
      await api.createAiConfig({ ...aiForm, apiKey: aiForm.apiKey.trim() });
    }
    aiConfigDialogVisible.value = false;
    await loadAiConfigs();
    ElMessage.success(
      editingAiConfigId.value ? "AI 配置已更新" : "AI 配置已添加",
    );
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    savingAiConfig.value = false;
  }
}

async function toggleAiConfig(config: AiProviderConfig, enabled: boolean) {
  try {
    await api.updateAiConfig(config.id, { enabled });
    await loadAiConfigs();
    ElMessage.success(enabled ? "AI 配置已启用" : "AI 配置已停用");
  } catch (error) {
    notifyError(error, "操作失败");
  }
}

async function makeDefaultAiConfig(config: AiProviderConfig) {
  try {
    await api.updateAiConfig(config.id, { isDefault: true, enabled: true });
    await loadAiConfigs();
    ElMessage.success(`已将“${config.name}”设为默认配置`);
  } catch (error) {
    notifyError(error, "操作失败");
  }
}

async function testAiConfig(config: AiProviderConfig) {
  testingAiConfigId.value = config.id;
  try {
    const result = await api.testAiConfig(config.id);
    aiConnectionResults.value = {
      ...aiConnectionResults.value,
      [config.id]: result,
    };
    ElMessage.success(`${config.name} 连接成功，耗时 ${result.latencyMs}ms`);
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    testingAiConfigId.value = null;
  }
}

async function removeAiConfig(config: AiProviderConfig) {
  try {
    await ElMessageBox.confirm(
      `确定删除 AI 配置“${config.name}”吗？`,
      "删除 AI 配置",
      {
        confirmButtonText: "确认删除",
        cancelButtonText: "取消",
        type: "warning",
      },
    );
    await api.deleteAiConfig(config.id);
    await loadAiConfigs();
    ElMessage.success("AI 配置已删除");
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    notifyError(error, "操作失败");
  }
}

function resetForm() {
  Object.assign(form, {
    name: "",
    code: "",
    repositoryUrl: "",
    productionBranch: "production",
  });
}

function openCreateProject() {
  editingProjectId.value = null;
  resetForm();
  dialogVisible.value = true;
}

function openEditProject(project: Project) {
  editingProjectId.value = project.id;
  Object.assign(form, {
    name: project.name,
    code: project.code,
    repositoryUrl: project.repositoryUrl,
    productionBranch: project.productionBranch,
  });
  dialogVisible.value = true;
}

async function saveProject() {
  savingProject.value = true;
  try {
    const payload: CreateProjectInput = {
      ...form,
    };
    const project = editingProjectId.value
      ? await api.updateProject(editingProjectId.value, payload)
      : await api.createProject(payload);
    dialogVisible.value = false;
    resetForm();
    await loadData();
    ElMessage.success(editingProjectId.value ? "服务已更新" : "服务已添加");
    editingProjectId.value = null;
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    savingProject.value = false;
  }
}

async function removeProject(project: Project) {
  try {
    const impact = await api.getProjectDeletionImpact(project.id);
    if (impact.requiresForce) {
      const details = [
        [impact.analysisTaskCount, '次变更分析'],
        [impact.inspectionLogCount, '条巡检日志'],
        [impact.notificationDeliveryCount, '条通知记录'],
      ]
        .filter(([count]) => Number(count) > 0)
        .map(([count, label]) => `${count} ${label}`)
        .join('、');
      const result = await ElMessageBox.prompt(
        `将永久删除服务及其关联的 ${details}，此操作不可恢复。请输入服务名称“${project.name}”确认：`,
        '永久删除服务',
        {
          confirmButtonText: '永久删除',
          cancelButtonText: '取消',
          type: 'error',
          inputPlaceholder: project.name,
          inputValidator: (value) =>
            value === project.name ? true : `请输入完整服务名称：${project.name}`,
        },
      );
      await api.deleteProject(project.id, {
        force: true,
        confirmation: result.value,
      });
    } else {
      await ElMessageBox.confirm(
        `确定删除服务“${project.name}”吗？此操作不可恢复。`,
        '删除服务',
        {
          confirmButtonText: '确认删除',
          cancelButtonText: '取消',
          type: 'warning',
        },
      );
      await api.deleteProject(project.id);
    }
    await loadData();
    ElMessage.success("服务已删除");
  } catch (error) {
    if (error === "cancel" || error === "close") return;
    notifyError(error, "操作失败");
  }
}

function analysisFor(projectId: string) {
  return latestAnalysisByProject.value.get(projectId);
}

function analysisIsActive(projectId: string) {
  const status = analysisFor(projectId)?.status;
  return status === "READY" || status === "RUNNING";
}

function analysisStatusLabel(status: AnalysisTask["status"] | undefined) {
  return {
    READY: "等待分析",
    RUNNING: "变更分析中",
    SUCCESS: "分析完成",
    FAILED: "分析失败",
    CANCELLED: "已取消",
    NO_CHANGES: "无变更",
  }[status ?? "READY"];
}

function riskLabel(level: AnalysisTask["riskLevel"]) {
  return {
    LOW: "低风险",
    MEDIUM: "中风险",
    HIGH: "高风险",
    CRITICAL: "严重风险",
  }[level ?? "LOW"];
}

function confidenceLabel(confidence: "HIGH" | "MEDIUM" | "LOW" | undefined) {
  return { HIGH: "高置信", MEDIUM: "中置信", LOW: "低置信" }[
    confidence ?? "LOW"
  ];
}

function symbolKindLabel(kind: CodeSymbolKind) {
  return {
    CLASS: "类",
    METHOD: "方法",
    FUNCTION: "函数",
    INTERFACE: "接口",
    TYPE: "类型",
    PROPERTY: "属性",
  }[kind];
}

function symbolChangeLabel(changeType: "ADDED" | "MODIFIED" | "DELETED") {
  return { ADDED: "新增", MODIFIED: "修改", DELETED: "删除" }[changeType];
}

function analysisDetail(projectId: string) {
  return analysisDetails.value[projectId] ?? analysisFor(projectId);
}

function isExpanded(projectId: string) {
  return expandedProjectIds.value.includes(projectId);
}

type AnalysisDetailSection = "symbols" | "files";

function detailSectionKey(projectId: string, section: AnalysisDetailSection) {
  return `${analysisDetail(projectId)?.id ?? projectId}:${section}`;
}

function isDetailSectionExpanded(
  projectId: string,
  section: AnalysisDetailSection,
) {
  return expandedDetailSections.value.includes(
    detailSectionKey(projectId, section),
  );
}

function toggleDetailSection(
  projectId: string,
  section: AnalysisDetailSection,
) {
  const key = detailSectionKey(projectId, section);
  expandedDetailSections.value = expandedDetailSections.value.includes(key)
    ? expandedDetailSections.value.filter((item) => item !== key)
    : [...expandedDetailSections.value, key];
}

async function toggleAnalysis(project: Project) {
  if (isExpanded(project.id)) {
    expandedProjectIds.value = expandedProjectIds.value.filter(
      (id) => id !== project.id,
    );
    return;
  }

  const task = analysisFor(project.id);
  if (!task) return;
  expandedProjectIds.value = [...expandedProjectIds.value, project.id];

  if (analysisDetails.value[project.id]?.files) return;
  detailLoadingProjectId.value = project.id;
  try {
    const detail = await api.getAnalysis(task.id);
    analysisDetails.value = {
      ...analysisDetails.value,
      [project.id]: detail,
    };
  } catch (error) {
    expandedProjectIds.value = expandedProjectIds.value.filter(
      (id) => id !== project.id,
    );
    notifyError(error, "操作失败");
  } finally {
    detailLoadingProjectId.value = null;
  }
}

function currentVersion(project: Project) {
  return (
    project.detectedCommit ??
    analysisFor(project.id)?.targetCommit ??
    project.lastAnalyzedCommit
  );
}

function previousVersion(project: Project) {
  return (
    project.previousDetectedCommit ??
    analysisFor(project.id)?.baseCommit ??
    null
  );
}

function intervalVersions(project: Project) {
  if (project.pendingCommits?.length) return project.pendingCommits;
  const task = analysisFor(project.id);
  if (!task?.commits?.length) return [];
  return task.commits.map((commit) => ({
    sha: commit.sha,
    shortSha: commit.shortSha,
    subject: commit.subject,
  }));
}

function pushState(project: Project) {
  if (project.checkStatus === "FAILED") return "error";
  if (project.checkStatus === "RUNNING") return "checking";
  if (!project.lastCheckedAt) return "unknown";
  return project.detectedCommit !== project.lastAnalyzedCommit ? "yes" : "no";
}

const formatCheckedAt = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : "";

const formatLogTime = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(new Date(value))
    : "—";

function inspectionDuration(log: InspectionLog) {
  if (!log.finishedAt) return "执行中";
  const duration = Math.max(
    0,
    new Date(log.finishedAt).getTime() - new Date(log.startedAt).getTime(),
  );
  return duration < 1000 ? `${duration}ms` : `${(duration / 1000).toFixed(1)}s`;
}

function formatDuration(durationMs: number | null) {
  if (durationMs === null) return "执行中";
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function analysisLogStatusLabel(status: AnalysisExecutionLog["status"]) {
  return {
    READY: "等待执行",
    RUNNING: "执行中",
    SUCCESS: "成功",
    FAILED: "失败",
    CANCELLED: "已取消",
    NO_CHANGES: "无变更",
    DISABLED: "未启用",
  }[status];
}

function deliveryStatusLabel(status: NotificationDeliveryLog["status"]) {
  return status === "SUCCESS" ? "成功" : "失败";
}

function openProjectAnalysisLogs(project: Project) {
  openLogsView("CHANGE_ANALYSIS", project.id);
}

async function loadInspectionLogs(resetPage = false) {
  if (resetPage) inspectionLogPage.value = 1;
  inspectionLogLoading.value = true;
  try {
    const result = await api.listInspectionLogs({
      page: inspectionLogPage.value,
      pageSize: 10,
      projectId: inspectionLogFilters.projectId || undefined,
      status: inspectionLogFilters.status || undefined,
      triggerType: inspectionLogFilters.triggerType || undefined,
    });
    inspectionLogs.value = result.items;
    inspectionLogTotal.value = result.total;
    inspectionLogPage.value = result.page;
    inspectionLogTotalPages.value = result.totalPages;
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    inspectionLogLoading.value = false;
  }
}

function openInspectionLogs() {
  inspectionLogVisible.value = true;
  inspectionLogPage.value = 1;
  void loadInspectionLogs();
}

function resetInspectionLogFilters() {
  Object.assign(inspectionLogFilters, {
    projectId: "",
    status: "",
    triggerType: "",
  });
  void loadInspectionLogs(true);
}

function changeInspectionLogPage(page: number) {
  if (page < 1 || page > inspectionLogTotalPages.value) return;
  inspectionLogPage.value = page;
  void loadInspectionLogs();
}

function showInspectionError(log: InspectionLog) {
  void ElMessageBox.alert(
    log.errorMessage ?? "未记录失败原因",
    `${log.projectName} · 巡检失败`,
    {
      confirmButtonText: "关闭",
      customClass: "inspection-error-message",
    },
  );
}

async function inspectAllProjects() {
  checkingAll.value = true;
  try {
    projects.value = await api.inspectAllProjects();
    const failed = projects.value.filter(
      (project) => project.checkStatus === "FAILED",
    ).length;
    failed
      ? ElMessage.warning(`巡检完成，${failed} 个服务配置异常`)
      : ElMessage.success("全部服务巡检完成");
    if (inspectionLogVisible.value) await loadInspectionLogs();
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    checkingAll.value = false;
  }
}

function triageMessage(project: Project, triage: AnalysisTriageResult) {
  const moduleNames = triage.affectedModules.map((item) => item.name).join("、");
  return [
    triage.summary,
    moduleNames ? `可能涉及业务模块：${moduleNames}` : null,
    `业务相关 ${triage.counts.businessRelevant} / 待确认 ${triage.counts.needsReview} / 技术验证 ${triage.counts.technicalValidation} / 忽略 ${triage.counts.ignored}`,
  ].filter(Boolean).join(" ");
}

async function promptSkipCount(project: Project) {
  let count: number;
  try {
    const result = await ElMessageBox.prompt(
      "输入要连续跳过的版本次数（1-20）。当前待检测版本计为第 1 次；期间该项目的新版本将自动跳过，不再分析。",
      `跳过分析 · ${project.name}`,
      {
        confirmButtonText: "确认跳过",
        cancelButtonText: "取消",
        inputValue: "1",
        inputPattern: /^(?:[1-9]|1\d|20)$/,
        inputErrorMessage: "请输入 1-20 的整数",
      },
    );
    count = Number(result.value);
  } catch {
    return;
  }
  try {
    const result = await api.skipProjectVersion(project.id, count);
    ElMessage.success(
      result.skipRemaining > 0
        ? `已跳过当前版本，后续 ${result.skipRemaining} 个新版本将自动跳过`
        : "已跳过当前版本",
    );
    await loadData();
  } catch (error) {
    notifyError(error, "跳过版本失败");
  }
}

async function skipDetection(project: Project) {
  if (skippingProjectId.value) return;
  skippingProjectId.value = project.id;
  try {
    await promptSkipCount(project);
  } finally {
    skippingProjectId.value = null;
  }
}

async function startDetection(project: Project) {
  detectingProjectId.value = project.id;
  try {
    const triage = await api.triageProject(project.id);
    if (triage.decision === "NO_CHANGES" || triage.decision === "SKIPPED") {
      ElMessage.info(triage.summary);
      await loadData();
      return;
    }
    let shouldAnalyze = false;
    try {
      await ElMessageBox.confirm(
        triageMessage(project, triage),
        `回归预检 · ${project.name}`,
        {
          confirmButtonText: triage.decision === "REQUIRED" ? "开始分析" : "仍然分析",
          cancelButtonText: "跳过",
          distinguishCancelAndClose: true,
          type: triage.decision === "REQUIRED" ? "warning" : "info",
        },
      );
      shouldAnalyze = true;
    } catch (action) {
      if (action === "cancel") {
        await promptSkipCount(project);
        return;
      }
      if (action === "close") return;
      throw action;
    }
    if (!shouldAnalyze) return;
    const task = await api.createAnalysis(project.id);
    analysisDetails.value = {
      ...analysisDetails.value,
      [project.id]: task,
    };
    analyses.value = [
      task,
      ...analyses.value.filter((item) => item.id !== task.id),
    ];
    if (!expandedProjectIds.value.includes(project.id)) {
      expandedProjectIds.value = [...expandedProjectIds.value, project.id];
    }
    ElMessage.success(
      task.status === "NO_CHANGES"
        ? `${project.name} 当前没有新推送`
        : `${project.name} 已提交变更分析`,
    );
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    detectingProjectId.value = null;
  }
}

async function rerunAnalysis(project: Project) {
  const source = analysisDetail(project.id);
  if (!source) return;

  rerunningProjectId.value = project.id;
  try {
    const task = await api.rerunAnalysis(source.id);
    analysisDetails.value = {
      ...analysisDetails.value,
      [project.id]: task,
    };
    analyses.value = [
      task,
      ...analyses.value.filter((item) => item.id !== task.id),
    ];
    ElMessage.success(
      `${project.name} 已重新提交变更分析`,
    );
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    rerunningProjectId.value = null;
  }
}

async function updateRegressionFeedback(
  projectId: string,
  analysisId: string,
  targetId: string,
  decision: 'CONFIRMED' | 'EXCLUDED' | 'PENDING',
) {
  try {
    const task = await api.updateRegressionFeedback(analysisId, targetId, { decision });
    analysisDetails.value = { ...analysisDetails.value, [projectId]: task };
    analyses.value = analyses.value.map((item) => item.id === task.id ? task : item);
    if (decision === 'CONFIRMED') ElMessage.success('已确认需要回归');
    else if (decision === 'EXCLUDED') ElMessage.success('已标记本次无需回归');
  } catch (error) {
    notifyError(error, '保存回归反馈失败');
  }
}

async function testProjectConnection(project: Project) {
  testingConnectionId.value = project.id;
  try {
    const result = await api.testProjectConnection(project.id);
    connectionResults.value = {
      ...connectionResults.value,
      [project.id]: result,
    };
    result.success
      ? ElMessage.success(`${project.name} 连接正常`)
      : ElMessage.error(`${project.name}：${result.message}`);
  } catch (error) {
    notifyError(error, "操作失败");
  } finally {
    testingConnectionId.value = null;
  }
}

async function pollActiveAnalyses(force = false) {
  if (analysisPollInFlight) return;
  if (
    !force &&
    !analyses.value.some(
      (task) => ["READY", "RUNNING"].includes(task.status),
    )
  ) {
    return;
  }
  analysisPollInFlight = true;
  analysisPolling.value = true;
  try {
    const previous = new Map(
      analyses.value.map((task) => [
        task.id,
        { status: task.status },
      ]),
    );
    const next = await api.listAnalyses();
    analyses.value = next;
    analysisPollingError.value = null;
    analysisPollingFailedAt.value = null;
    for (const task of next) {
      if (
        expandedProjectIds.value.includes(task.projectId) &&
        ["READY", "RUNNING"].includes(task.status)
      ) {
        analysisDetails.value = {
          ...analysisDetails.value,
          [task.projectId]: {
            ...analysisDetails.value[task.projectId],
            ...task,
          },
        };
      }
    }
    const completed = next.filter((task) => {
      const old = previous.get(task.id);
      return (
        ["READY", "RUNNING"].includes(old?.status ?? "") &&
        !["READY", "RUNNING"].includes(task.status)
      );
    });
    for (const task of completed) {
      const detail = await api.getAnalysis(task.id);
      analysisDetails.value = {
        ...analysisDetails.value,
        [task.projectId]: detail,
      };
    }
    if (
      completed.some((task) =>
        !["READY", "RUNNING"].includes(task.status),
      )
    ) {
      projects.value = await api.listProjects();
    }
  } catch (error) {
    // 保留当前数据并继续自动重试，但必须明确提示页面数据可能已经过期。
    analysisPollingError.value = error instanceof Error
      ? error.message
      : "分析状态刷新失败";
    analysisPollingFailedAt.value = new Date().toISOString();
  } finally {
    analysisPollInFlight = false;
    analysisPolling.value = false;
  }
}

function refreshAnalysisStatus() {
  return pollActiveAnalyses(true);
}

onMounted(() => void initializeAuth());

onBeforeUnmount(() => {
  stopBackgroundTasks();
});

  return {
    projects,
    analyses,
    loading,
    dialogVisible,
    LOGS_PAGE_SIZE,
    activeView,
    editingProjectId,
    savingProject,
    detectingProjectId,
    skippingProjectId,
    rerunningProjectId,
    testingConnectionId,
    connectionResults,
    detailLoadingProjectId,
    checkingAll,
    inspectionLogVisible,
    inspectionLogLoading,
    inspectionLogs,
    inspectionLogTotal,
    inspectionLogPage,
    inspectionLogTotalPages,
    inspectionLogFilters,
    logsTab,
    logsLoading,
    logsProjectId,
    logsStatus,
    logsPage,
    logsTotal,
    logsTotalPages,
    analysisLogs,
    deliveryLogs,
    expandedProjectIds,
    analysisDetails,
    analysisPollingError,
    analysisPollingFailedAt,
    analysisPolling,
    expandedDetailSections,
    aiConfigs,
    aiConfigLoading,
    aiConfigDialogVisible,
    editingAiConfigId,
    savingAiConfig,
    testingAiConfigId,
    aiConnectionResults,
    pendingNotificationConfig,
    pendingNotificationLoading,
    savingPendingNotification,
    testingPendingNotification,
    automationConfig,
    automationConfigLoading,
    savingAutomationConfig,
    authLoading,
    authSubmitting,
    bootstrapRequired,
    currentSession,
    isAdmin,
    form,
    aiForm,
    pendingNotificationForm,
    automationForm,
    loginForm,
    bootstrapForm,
    latestAnalysisByProject,
    shortCommit,
    logsStatusOptions,
    formatCheckedAt,
    formatLogTime,
    startBackgroundTasks,
    stopBackgroundTasks,
    initializeAuth,
    submitAuth,
    logout,
    loadData,
    loadAiConfigs,
    loadPendingNotificationConfig,
    loadAutomationConfig,
    setAutoInspection,
    setAutoChangeAnalysis,
    saveAutomationConfig,
    openBaseConfigView,
    openLogsView,
    loadLogs,
    changeLogsTab,
    onLogsFilterChange,
    changeLogsPage,
    savePendingNotificationConfig,
    testPendingNotification,
    resetAiForm,
    openCreateAiConfig,
    openEditAiConfig,
    saveAiConfig,
    toggleAiConfig,
    makeDefaultAiConfig,
    testAiConfig,
    removeAiConfig,
    resetForm,
    openCreateProject,
    openEditProject,
    saveProject,
    removeProject,
    analysisFor,
    analysisIsActive,
    analysisStatusLabel,
    riskLabel,
    confidenceLabel,
    symbolKindLabel,
    symbolChangeLabel,
    analysisDetail,
    isExpanded,
    detailSectionKey,
    isDetailSectionExpanded,
    toggleDetailSection,
    toggleAnalysis,
    currentVersion,
    previousVersion,
    intervalVersions,
    pushState,
    inspectionDuration,
    formatDuration,
    analysisLogStatusLabel,
    deliveryStatusLabel,
    openProjectAnalysisLogs,
    loadInspectionLogs,
    openInspectionLogs,
    resetInspectionLogFilters,
    changeInspectionLogPage,
    showInspectionError,
    inspectAllProjects,
    startDetection,
    skipDetection,
    rerunAnalysis,
    updateRegressionFeedback,
    testProjectConnection,
    pollActiveAnalyses,
    refreshAnalysisStatus,
  };
}

export type AppController = ReturnType<typeof useAppController>;
