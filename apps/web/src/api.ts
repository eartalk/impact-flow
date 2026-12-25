import type {
  AnalysisTask,
  AutomationConfig,
  AnalysisLogPage,
  AnalysisLogQuery,
  AiProviderConfig,
  AiProviderConnectionTest,
  CreateAiProviderConfigInput,
  CreateProjectInput,
  InspectionLogPage,
  InspectionLogQuery,
  NotificationDeliveryLogPage,
  NotificationDeliveryLogQuery,
  PendingNotificationConfig,
  PendingNotificationConnectionTest,
  Project,
  ProjectDeletionImpact,
  RepositoryConnectionTest,
  UpdateProjectInput,
  UpdateAiProviderConfigInput,
  UpdateAutomationConfigInput,
  UpdatePendingNotificationConfigInput,
  VersionDetection,
  AuthSession,
  BootstrapInput,
  BootstrapStatus,
  LoginInput,
  UpdateRegressionFeedbackInput,
  QualityReport,
  AnalysisTriageResult,
  RequirementSourceStatus,
} from '@impact-flow/contracts';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const message = Array.isArray(payload?.message)
      ? payload.message.join('；')
      : payload?.message;
    throw new Error(message || `请求失败（${response.status}）`);
  }

  return (await response.json()) as T;
}

export const api = {
  getBootstrapStatus: () =>
    request<BootstrapStatus>('/api/auth/bootstrap-status'),
  bootstrap: (input: BootstrapInput) =>
    request<AuthSession>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  login: (input: LoginInput) =>
    request<AuthSession>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  logout: () =>
    request<{ success: boolean }>('/api/auth/logout', { method: 'POST' }),
  getCurrentSession: () => request<AuthSession>('/api/auth/me'),
  listProjects: () => request<Project[]>('/api/projects'),
  createProject: (input: CreateProjectInput) =>
    request<Project>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProject: (id: string, input: UpdateProjectInput) =>
    request<Project>(`/api/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  getProjectDeletionImpact: (id: string) =>
    request<ProjectDeletionImpact>(`/api/projects/${id}/deletion-impact`),
  deleteProject: (id: string, options?: { force?: boolean; confirmation?: string }) => {
    const params = new URLSearchParams();
    if (options?.force) params.set('force', 'true');
    if (options?.confirmation) params.set('confirmation', options.confirmation);
    const suffix = params.size ? `?${params.toString()}` : '';
    return request<{ deleted: boolean; forced: boolean; deletedRecords: number }>(`/api/projects/${id}${suffix}`, {
      method: 'DELETE',
    });
  },
  detectVersion: (projectId: string) =>
    request<VersionDetection>(`/api/projects/${projectId}/detect-version`, {
      method: 'POST',
    }),
  inspectProject: (projectId: string) =>
    request<Project>(`/api/projects/${projectId}/inspect-version`, {
      method: 'POST',
    }),
  testProjectConnection: (projectId: string) =>
    request<RepositoryConnectionTest>(`/api/projects/${projectId}/test-connection`, {
      method: 'POST',
    }),
  inspectAllProjects: () =>
    request<Project[]>('/api/projects/inspect-all', {
      method: 'POST',
    }),
  listInspectionLogs: (query: InspectionLogQuery = {}) => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== '') params.set(key, String(value));
    });
    const suffix = params.size ? `?${params.toString()}` : '';
    return request<InspectionLogPage>(`/api/projects/inspection-logs${suffix}`);
  },
  listAnalyses: () => request<AnalysisTask[]>('/api/analyses'),
  getAnalysis: (id: string) => request<AnalysisTask>(`/api/analyses/${id}`),
  createAnalysis: (projectId: string) =>
    request<AnalysisTask>('/api/analyses', {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    }),
  triageProject: (projectId: string) =>
    request<AnalysisTriageResult>(`/api/projects/${projectId}/triage`, {
      method: 'POST',
    }),
  skipProjectVersion: (projectId: string, count: number) =>
    request<{ skipped: boolean; targetCommit: string; skipRemaining: number }>(
      `/api/projects/${projectId}/skip`,
      {
        method: 'POST',
        body: JSON.stringify({ count }),
      },
    ),
  rerunAnalysis: (id: string) =>
    request<AnalysisTask>(`/api/analyses/${id}/rerun`, {
      method: 'POST',
    }),
  updateRegressionFeedback: (
    analysisId: string,
    targetId: string,
    input: UpdateRegressionFeedbackInput,
  ) => request<AnalysisTask>(
    `/api/analyses/${analysisId}/regression-targets/${encodeURIComponent(targetId)}/feedback`,
    { method: 'PATCH', body: JSON.stringify(input) },
  ),
  listAnalysisLogs: (query: AnalysisLogQuery) => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== '') params.set(key, String(value));
    });
    return request<AnalysisLogPage>(`/api/analyses/logs?${params.toString()}`);
  },
  listAiConfigs: () => request<AiProviderConfig[]>('/api/ai-configs'),
  getAutomationConfig: () =>
    request<AutomationConfig>('/api/automation-config'),
  updateAutomationConfig: (input: UpdateAutomationConfigInput) =>
    request<AutomationConfig>('/api/automation-config', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  createAiConfig: (input: CreateAiProviderConfigInput) =>
    request<AiProviderConfig>('/api/ai-configs', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAiConfig: (id: string, input: UpdateAiProviderConfigInput) =>
    request<AiProviderConfig>(`/api/ai-configs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAiConfig: (id: string) =>
    request<{ deleted: boolean }>(`/api/ai-configs/${id}`, { method: 'DELETE' }),
  testAiConfig: (id: string) =>
    request<AiProviderConnectionTest>(`/api/ai-configs/${id}/test`, { method: 'POST' }),
  getPendingNotificationConfig: () =>
    request<PendingNotificationConfig>('/api/pending-notification-config'),
  updatePendingNotificationConfig: (
    input: UpdatePendingNotificationConfigInput,
  ) =>
    request<PendingNotificationConfig>('/api/pending-notification-config', {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  testPendingNotification: () =>
    request<PendingNotificationConnectionTest>(
      '/api/pending-notification-config/test',
      { method: 'POST' },
    ),
  listNotificationDeliveryLogs: (query: NotificationDeliveryLogQuery = {}) => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([key, value]) => {
      if (value !== undefined && value !== '') params.set(key, String(value));
    });
    const suffix = params.size ? `?${params.toString()}` : '';
    return request<NotificationDeliveryLogPage>(
      `/api/pending-notification-config/logs${suffix}`,
    );
  },
  getQualityReport: (days?: number) =>
    request<QualityReport>(
      days ? `/api/quality-report?days=${encodeURIComponent(String(days))}` : '/api/quality-report',
    ),
  listRequirementSources: () =>
    request<RequirementSourceStatus[]>('/api/requirement-sources'),
  startDingTalkSync: (nodeId?: string) =>
    request<{ started: boolean; status: string; syncTotal?: number; syncCompleted?: number }>(
      '/api/requirement-sources/dingtalk/sync',
      { method: 'POST', body: JSON.stringify(nodeId ? { nodeId } : {}) },
    ),
};
