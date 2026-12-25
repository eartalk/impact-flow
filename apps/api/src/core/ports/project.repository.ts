import type {
  CreateProjectInput,
  InspectionLogPage,
  InspectionLogQuery,
  InspectionTrigger,
  Project,
  ProjectDeletionImpact,
  UpdateProjectInput,
} from '@impact-flow/contracts';

export const PROJECT_REPOSITORY = Symbol('PROJECT_REPOSITORY');

export interface ProjectRepository {
  findAll(): Promise<Project[]>;
  findById(id: string): Promise<Project | null>;
  findByCode(code: string): Promise<Project | null>;
  create(input: CreateProjectInput): Promise<Project>;
  update(id: string, input: UpdateProjectInput): Promise<Project>;
  remove(id: string): Promise<void>;
  getDeletionImpact(id: string): Promise<Omit<ProjectDeletionImpact, 'projectName'>>;
  forceRemove(id: string): Promise<void>;
  updateLastAnalyzedCommit(id: string, commit: string): Promise<void>;
  setSkipRemaining(id: string, count: number): Promise<void>;
  markInspectionRunning(id: string): Promise<void>;
  completeInspection(
    id: string,
    input: {
      detectedCommit: string;
      previousDetectedCommit: string;
      pendingCommits: import('@impact-flow/contracts').CommitSummary[];
    },
  ): Promise<Project>;
  failInspection(id: string, errorMessage: string): Promise<Project>;
  createInspectionLog(
    projectId: string,
    triggerType: InspectionTrigger,
  ): Promise<string>;
  completeInspectionLog(
    id: string,
    input: { detectedCommit: string; pendingCommitCount: number },
  ): Promise<void>;
  failInspectionLog(id: string, errorMessage: string): Promise<void>;
  findInspectionLogs(query: InspectionLogQuery): Promise<InspectionLogPage>;
  cleanupInspectionLogs(olderThan: Date): Promise<number>;
}
