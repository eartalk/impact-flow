import type {
  AnalysisTask,
  AnalysisTestPlan,
  AnalysisTestPlanModule,
  BusinessApiMatch,
  BusinessModuleReference,
  RegressionPlan,
  RegressionTarget,
} from '@impact-flow/contracts';
import {
  BUSINESS_CATALOG,
  type BusinessApiMapping,
  type BusinessModule,
} from './business-catalog.generated';

export interface CatalogSummary {
  modules: number;
  apiMappings: number;
  scenarios: number;
  sourceRevision: string | null;
  sourceDirty: boolean;
}

const apiIndex = new Map<string, Array<BusinessApiMatch & { sourcePaths: string[] }>>();
const sourcePathIndex = new Map<string, BusinessModuleReference[]>();

for (const module of BUSINESS_CATALOG.modules) {
  const reference: BusinessModuleReference = {
    code: module.code,
    name: module.name,
    testPath: module.testPath,
  };
  for (const mapping of module.apiMappings) {
    const match = toMatch(module, mapping);
    for (const key of routeKeys(mapping.method, mapping.path)) {
      const bucket = apiIndex.get(key) ?? [];
      if (!bucket.some((item) => sameApi(item, match))) bucket.push(match);
      apiIndex.set(key, bucket);
    }
    for (const path of mapping.sourcePaths ?? []) {
      const normalized = normalizeSourcePath(path);
      if (!normalized) continue;
      const modules = sourcePathIndex.get(normalized) ?? [];
      if (!modules.some((item) => item.code === reference.code)) modules.push(reference);
      sourcePathIndex.set(normalized, modules);
    }
  }
}

export function catalogSummary(): CatalogSummary {
  return {
    modules: BUSINESS_CATALOG.modules.length,
    apiMappings: BUSINESS_CATALOG.modules.reduce(
      (sum, module) => sum + module.apiMappings.length,
      0,
    ),
    scenarios: BUSINESS_CATALOG.modules.reduce(
      (sum, module) => sum + module.scenarios.length,
      0,
    ),
    sourceRevision: BUSINESS_CATALOG.sourceRevision,
    sourceDirty: BUSINESS_CATALOG.sourceDirty,
  };
}

/** 按 HTTP method + path 匹配自动化测试项目的业务归属。 */
export function matchBusinessApis(entryPoints: readonly string[]): BusinessApiMatch[] {
  const matches: BusinessApiMatch[] = [];
  for (const entryPoint of entryPoints) {
    const parsed = parseHttpEntryPoint(entryPoint);
    if (!parsed) continue;
    for (const key of routeKeys(parsed.method, parsed.path)) {
      for (const item of apiIndex.get(key) ?? []) {
        if (!matches.some((existing) => sameApi(existing, item))) {
          matches.push(item);
        }
      }
    }
  }
  return matches;
}

/**
 * 没有 HTTP 入口时，根据文档里维护的「来源或触发入口」路径推断业务模块。
 * 只接受完整或后缀路径匹配，找不到就保持未归属，避免靠文件名乱猜。
 */
export function matchBusinessModulesByPaths(paths: readonly string[]): BusinessModuleReference[] {
  const scores = new Map<string, { reference: BusinessModuleReference; hits: number }>();
  for (const rawPath of paths) {
    const normalized = normalizeSourcePath(rawPath);
    if (!normalized) continue;
    for (const [documentedPath, modules] of sourcePathIndex) {
      if (!sourcePathMatches(normalized, documentedPath)) continue;
      for (const module of modules) {
        const current = scores.get(module.code) ?? { reference: module, hits: 0 };
        current.hits += 1;
        scores.set(module.code, current);
      }
    }
  }
  return [...scores.values()]
    .sort((a, b) => b.hits - a.hits || a.reference.name.localeCompare(b.reference.name))
    .slice(0, 3)
    .map((item) => item.reference);
}

/**
 * 用业务模块知识库补充 RegressionPlan。
 * - 有 HTTP entry point 的目标：匹配到 业务模块 + 实际接口用途 + 测试文件。
 * - 没有 HTTP 入口的目标：根据证据里的源码路径匹配业务模块。
 * 没有命中时保持原样，不伪造业务归属。
 */
export function enrichRegressionPlan(plan: RegressionPlan): RegressionPlan {
  return {
    ...plan,
    targets: plan.targets.map((target) => enrichTarget(target)),
  };
}

function enrichTarget(target: RegressionTarget): RegressionTarget {
  const apiMatches = matchBusinessApis(target.entryPoints ?? []);
  if (apiMatches.length) {
    const modules = uniqueModules(apiMatches.map((match) => ({
      code: match.moduleCode,
      name: match.moduleName,
      testPath: testPathFor(match.moduleCode),
    })));
    const purposes = [...new Set(apiMatches.map((match) => match.purpose).filter(Boolean))];
    const moduleNames = modules.map((module) => module.name).join(' / ');
    return {
      ...target,
      businessModules: modules,
      businessApiMatches: apiMatches,
      automatedTestPaths: automatedTestPathsFor(apiMatches, modules),
      businessDomain: moduleNames,
      businessScenario: purposes.length ? `${moduleNames}：${purposes.join('、')}` : target.businessScenario,
    };
  }

  const paths = extractTargetFilePaths(target);
  const modules = matchBusinessModulesByPaths(paths);
  if (!modules.length) return target;
  return {
    ...target,
    businessModules: modules,
    automatedTestPaths: modules.map((module) => module.testPath),
    businessDomain: modules.map((module) => module.name).join(' / '),
  };
}

export function buildAnalysisTestPlan(task: AnalysisTask): AnalysisTestPlan {
  const modules = new Map<string, AnalysisTestPlanModule & { order: number }>();
  const targets = task.regressionPlan?.targets ?? [];
  for (const target of targets) {
    const moduleRefs = target.businessModules ?? [];
    for (const moduleRef of moduleRefs) {
      const matches = (target.businessApiMatches ?? []).filter(
        (match) => match.moduleCode === moduleRef.code,
      );
      const entry = modules.get(moduleRef.code) ?? {
        moduleCode: moduleRef.code,
        moduleName: moduleRef.name,
        testPath: moduleRef.testPath,
        testFiles: [],
        apiEndpoints: [],
        scenarios: [],
        targetIds: [],
        priority: target.priority,
        testCommand: `pytest ${moduleRef.testPath} -q`,
        order: modules.size,
      };
      entry.testFiles = unique([...entry.testFiles, ...matches.flatMap((match) => match.testFiles)]);
      entry.apiEndpoints = unique([
        ...entry.apiEndpoints,
        ...matches.map((match) => `${match.method} ${match.path}`),
      ]);
      entry.scenarios = unique([
        ...entry.scenarios,
        ...matches.flatMap((match) => match.scenarios),
      ]).slice(0, 30);
      entry.targetIds = unique([...entry.targetIds, target.id]);
      if (priorityRank(target.priority) < priorityRank(entry.priority)) {
        entry.priority = target.priority;
      }
      modules.set(moduleRef.code, entry);
    }
  }
  return {
    analysisId: task.id,
    modules: [...modules.values()]
      .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.order - b.order)
      .map(({ order: _order, ...module }) => module),
  };
}

function uniqueModules(modules: BusinessModuleReference[]): BusinessModuleReference[] {
  const seen = new Set<string>();
  return modules.filter((module) => {
    if (seen.has(module.code)) return false;
    seen.add(module.code);
    return true;
  });
}

function automatedTestPathsFor(
  matches: BusinessApiMatch[],
  modules: BusinessModuleReference[],
) {
  const paths = unique(matches.flatMap((match) => match.testFiles));
  return paths.length ? paths : modules.map((module) => module.testPath);
}

function testPathFor(moduleCode: string) {
  return BUSINESS_CATALOG.modules.find((module) => module.code === moduleCode)?.testPath ?? `tests/${moduleCode}`;
}

function extractTargetFilePaths(target: RegressionTarget): string[] {
  const result = new Set<string>();
  for (const key of target.sourceSymbolKeys ?? []) {
    const afterProject = key.split('::')[1] ?? key;
    const file = afterProject.split('#')[0];
    if (file) result.add(file);
  }
  for (const evidence of target.evidence ?? []) {
    const matches = evidence.match(/[A-Za-z0-9_.@/-]+\.(?:tsx?|jsx?|vue)/g) ?? [];
    for (const file of matches) result.add(file);
  }
  return [...result];
}

function toMatch(module: BusinessModule, mapping: BusinessApiMapping): BusinessApiMatch & { sourcePaths: string[] } {
  return {
    moduleCode: module.code,
    moduleName: module.name,
    service: mapping.service,
    method: mapping.method.toUpperCase(),
    path: mapping.path,
    purpose: mapping.purpose,
    status: mapping.status,
    testFiles: mapping.testFiles,
    scenarios: mapping.scenarios,
    sourcePaths: mapping.sourcePaths ?? [],
  };
}

function sameApi(a: { moduleCode: string; service: string; method: string; path: string }, b: { moduleCode: string; service: string; method: string; path: string }) {
  return a.moduleCode === b.moduleCode
    && a.service === b.service
    && a.method === b.method
    && normalizeRoute(a.path) === normalizeRoute(b.path);
}

function parseHttpEntryPoint(entryPoint: string) {
  const match = entryPoint.match(/^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+)/i);
  if (!match) return null;
  return { method: match[1].toUpperCase(), path: match[2] };
}

function routeKeys(method: string, path: string) {
  const normalized = normalizeRoute(path);
  const keys = [`${method.toUpperCase()} ${normalized}`];
  if (normalized.startsWith('/api/')) keys.push(`${method.toUpperCase()} ${normalized.slice(4)}`);
  else keys.push(`${method.toUpperCase()} /api${normalized}`);
  return keys;
}

function normalizeRoute(value: string) {
  return ('/' + value.trim().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+/, ''))
    .replace(/\{[^}]+\}|<[^>]+>|:[^/]+|\*|\$[^/]+/g, ':param')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
    .toLowerCase();
}

function normalizeSourcePath(value: string) {
  const normalized = value.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/:\d+(?::\d+)?$/, '').toLowerCase();
  if (!normalized || normalized.startsWith('/') || normalized.includes('..')) return '';
  return normalized;
}

function sourcePathMatches(actual: string, documented: string) {
  if (actual === documented) return true;
  if (actual.endsWith('/' + documented) || documented.endsWith('/' + actual)) return true;
  return false;
}

function priorityRank(priority: string) {
  return priority === 'P0' ? 0 : priority === 'P1' ? 1 : 2;
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}
