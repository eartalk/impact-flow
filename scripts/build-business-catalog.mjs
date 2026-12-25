#!/usr/bin/env node
/**
 * 从 yqz-api-test 的接口文档、测试目录和 YAML 场景生成 Impact Flow 使用的业务模块知识库。
 *
 * 用法：
 *   node scripts/build-business-catalog.mjs
 *   node scripts/build-business-catalog.mjs --source ../yqz-api-test
 *   node scripts/build-business-catalog.mjs --output apps/api/src/core/services/business-catalog.generated.ts
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const source = resolve(arg('--source', process.env.YQZ_API_TEST_DIR ?? join(root, '..', 'yqz-api-test')));
const output = resolve(arg(
  '--output',
  join(root, 'apps', 'api', 'src', 'core', 'services', 'business-catalog.generated.ts'),
));

if (!existsSync(join(source, 'tests'))) {
  throw new Error(`未找到自动化项目 tests 目录：${source}`);
}

const moduleNames = fallbackNames();
const testModules = readdirSync(join(source, 'tests'))
  .filter((name) => name !== '__pycache__' && statSync(join(source, 'tests', name)).isDirectory())
  .filter((name) => walk(join(source, 'tests', name)).some((file) => file.endsWith('.py')));
const moduleSet = new Set(testModules);

const modules = new Map(testModules.map((code) => [code, {
  code,
  name: moduleNames[code] ?? code,
  testPath: `tests/${code}`,
  apiMappings: [],
  scenarios: [],
}]));

// 从接口文档里读取「接口用途 / service + method + path / 测试归属模块」。
for (const doc of docsFiles()) {
  const lines = readFileSync(doc, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line.includes('|')) continue;
    const apiPattern = /`([^`\s|]+)\s*\+\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\+\s*([^`]+)`/gi;
    const matches = [...line.matchAll(apiPattern)];
    if (!matches.length) continue;

    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    const moduleCell = cells.find((cell) => {
      const value = cell.replace(/`/g, '').trim();
      return moduleSet.has(value.split('/')[0]);
    });
    if (!moduleCell) continue;
    const moduleCode = moduleCell.replace(/`/g, '').trim().split('/')[0];
    const module = modules.get(moduleCode);
    if (!module) continue;

    const status = cells.find((cell) => /^(待确认|待自动化|已自动化|不做自动化)/.test(cell))?.trim();
    for (const match of matches) {
      const [full, rawService, rawMethod, rawPath] = match;
      const apiCellIndex = cells.findIndex((cell) => cell.includes(full));
      let purpose = '';
      for (let index = apiCellIndex - 1; index >= 0; index -= 1) {
        const candidate = cells[index].replace(/`/g, '').trim();
        if (candidate && candidate !== '接口用途' && !/^[-: ]+$/.test(candidate)) {
          purpose = candidate;
          break;
        }
      }
      const testFiles = [...new Set([...line.matchAll(/tests\/[A-Za-z0-9_./-]+\.py/g)].map((m) => m[0]))].sort();
      const sourcePaths = extractSourcePaths(line);
      const key = `${rawService.toLowerCase()}|${rawMethod.toUpperCase()}|${normalizeRoute(rawPath)}`;
      const existing = module.apiMappings.find((item) =>
        `${item.service.toLowerCase()}|${item.method.toUpperCase()}|${normalizeRoute(item.path)}` === key,
      );
        if (existing) {
        existing.testFiles = [...new Set([...existing.testFiles, ...testFiles])].sort();
        existing.sourcePaths = [...new Set([...existing.sourcePaths, ...sourcePaths])].sort();
        if (!existing.purpose && purpose) existing.purpose = purpose;
        if (!existing.status && status) existing.status = status;
      } else {
        module.apiMappings.push({
          service: rawService.toLowerCase(),
          method: rawMethod.toUpperCase(),
          path: rawPath.trim(),
          purpose: purpose || rawPath.trim(),
          status: status ?? null,
          testFiles,
          scenarios: [],
          sourcePaths,
        });
      }
    }
  }
}

// 从 YAML 用例名中提取业务场景，并按 method + path 关联到接口。
const scenariosByModule = new Map();
for (const [moduleCode, module] of modules) {
  const yamlFiles = walk(join(source, 'test_cases', moduleCode)).filter((file) => file.endsWith('.yaml'));
  const scenarios = [];
  for (const file of yamlFiles) {
    for (const item of parseYamlCases(readFileSync(file, 'utf8'))) {
      if (!item.name) continue;
      scenarios.push(item.name);
      if (!item.method || !item.path) continue;
      for (const mapping of module.apiMappings) {
        if (mapping.method === item.method.toUpperCase() && normalizeRoute(mapping.path) === normalizeRoute(item.path)) {
          if (!mapping.scenarios.includes(item.name)) mapping.scenarios.push(item.name);
        }
      }
    }
  }
  module.scenarios = [...new Set(scenarios)];
  scenariosByModule.set(moduleCode, module.scenarios.length);
}

// 名称优先采用文档标题，其次採用 allure feature，再退回到手写映射。
for (const module of modules.values()) {
  const docName = docTitle(module.code);
  if (docName) module.name = docName;
  else if (module.name === module.code) module.name = featureName(module.code) ?? module.code;
}
for (const module of modules.values()) {
  module.apiMappings.sort((a, b) => a.method.localeCompare(b.method) || a.path.localeCompare(b.path));
}

const revision = git(['rev-parse', '--short', 'HEAD']);
const dirty = git(['status', '--porcelain']).length > 0;
const catalog = {
  generatedAt: new Date().toISOString(),
  source: 'yqz-api-test',
  sourceRevision: revision || null,
  sourceDirty: dirty,
  modules: [...modules.values()].sort((a, b) => a.code.localeCompare(b.code)),
};

const ts = `// AUTO-GENERATED by scripts/build-business-catalog.mjs. 不要手工修改。\n` +
  `// 来源：yqz-api-test（${catalog.sourceRevision ?? 'unknown'}${catalog.sourceDirty ? '，工作区有未提交改动' : ''}）\n\n` +
  `export interface BusinessApiMapping {\n` +
  `  service: string;\n  method: string;\n  path: string;\n  purpose: string;\n` +
  `  status: string | null;\n  testFiles: string[];\n  scenarios: string[];\n  sourcePaths: string[];\n}\n\n` +
  `export interface BusinessModule {\n  code: string;\n  name: string;\n  testPath: string;\n` +
  `  apiMappings: BusinessApiMapping[];\n  scenarios: string[];\n}\n\n` +
  `export const BUSINESS_CATALOG: {\n  generatedAt: string;\n  source: string;\n` +
  `  sourceRevision: string | null;\n  sourceDirty: boolean;\n  modules: BusinessModule[];\n} = ${JSON.stringify(catalog, null, 2)};\n`;

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, ts);
console.log(`Generated ${output}`);
console.log(`${modules.size} modules, ${[...modules.values()].reduce((sum, module) => sum + module.apiMappings.length, 0)} API mappings, ${[...modules.values()].reduce((sum, module) => sum + module.scenarios.length, 0)} scenario names`);
console.log('scenarios by module:', JSON.stringify(Object.fromEntries(scenariosByModule)));

function docsFiles() {
  return ['pc', 'app'].flatMap((platform) => {
    const base = join(source, 'docs', platform);
    if (!existsSync(base)) return [];
    return walk(base).filter((file) => file.endsWith('interfaces.md'));
  });
}

function docTitle(moduleCode) {
  for (const platform of ['pc', 'app']) {
    const file = join(source, 'docs', platform, moduleCode, 'interfaces.md');
    if (!existsSync(file)) continue;
    const first = readFileSync(file, 'utf8').split(/\r?\n/)[0] ?? '';
    const title = first.replace(/^#\s*/, '').replace(/\s*接口清单\s*$/, '').trim();
    if (title) return title;
  }
  return null;
}

function featureName(moduleCode) {
  const counts = new Map();
  for (const file of walk(join(source, 'tests', moduleCode)).filter((f) => f.endsWith('.py'))) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/allure\.feature\((["'])(.+?)\1\)/g)) {
      counts.set(match[2], (counts.get(match[2]) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function fallbackNames() {
  return {
    acceptance_report: '验收报告',
    ai_supervision: 'AI 监理',
    case_management: '案例管理',
    construction: '营建',
    dashboard: '灵动仪表盘',
    device: '设备管理',
    dispatch_scope: '派工范围',
    event_report: '事件报备',
    home: '家装',
    login: '登录与认证',
    marketing_video: '视频管理',
    owner_evaluation: '业主评价',
    period_adjustment: '工期调整',
    project_board: '工地看板',
    project_list: '工地列表',
    project_map: '工地地图与小区',
    project_problem: '工地问题',
    project_sign: '工地签到',
    satisfaction_visit: '满意度回访',
    technology: '工艺管理',
    worker_plan: '统筹派工',
  };
}

function normalizeRoute(value) {
  return ('/' + value.trim().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+/, ''))
    .replace(/\{[^}]+\}|:[^/]+|\*|\$[^/]+/g, ':param')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
    .toLowerCase();
}

function extractSourcePaths(line) {
  const found = line.match(/(?:[A-Za-z]:[\\/])?(?:[A-Za-z0-9_.@-]+[\\/])+[A-Za-z0-9_.@-]+\.(?:tsx?|jsx?|vue)/g) ?? [];
  return [...new Set(found
    .map((value) => value.replace(/\\/g, '/').replace(/^\.\//, ''))
    .filter((value) => !value.startsWith('/') && !value.includes('node_modules/'))
    .filter((value) => !/(^|\/)(tests?|test_cases|docs)\//.test(value)))]
    .sort();
}

function parseYamlCases(text) {
  const items = [];
  let current = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const nameMatch = rawLine.match(/^\s*-\s*name\s*:\s*(.+?)\s*$/);
    if (nameMatch) {
      if (current) items.push(current);
      current = { name: cleanYamlString(nameMatch[1]), method: null, path: null, service: null };
      continue;
    }
    if (!current) continue;
    const field = rawLine.match(/^\s+(service|method|path)\s*:\s*(.+?)\s*$/);
    if (field) current[field[1]] = cleanYamlString(field[2]);
  }
  if (current) items.push(current);
  return items;
}

function cleanYamlString(value) {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed.replace(/\s+#.*$/, '');
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  const result = [];
  for (const name of readdirSync(dir)) {
    if (name === '__pycache__' || name === '.pytest_cache') continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) result.push(...walk(full));
    else result.push(full);
  }
  return result;
}

function git(args) {
  try {
    return execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}
