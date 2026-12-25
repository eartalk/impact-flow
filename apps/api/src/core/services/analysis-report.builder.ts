import type { AnalysisTask, RegressionTarget } from '@impact-flow/contracts';
import { buildAnalysisTestPlan } from './business-catalog';

const PRIORITY_ORDER: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

/**
 * 把一次分析结果渲染为可直接贴进 PR / CI Step Summary 的 Markdown。
 * 只使用已经持久化的分析结果，不再调用 AI 或访问其他外部系统。
 */
export function renderAnalysisReport(task: AnalysisTask, maxTargets = 20): string {
  const lines: string[] = [];
  const short = (commit: string | null | undefined) =>
    commit ? commit.slice(0, 10) : '—';

  lines.push(`# Impact Flow 回归分析：${task.projectName}`);
  lines.push('');
  lines.push(`- 版本范围：\`${short(task.baseCommit)}\` → \`${short(task.targetCommit)}\``);
  lines.push(`- 状态：${task.status}`);
  if (task.riskLevel) lines.push(`- 风险等级：**${task.riskLevel}**`);
  if (task.riskSummary) lines.push(`- 摘要：${task.riskSummary}`);
  if (task.finishedAt) lines.push(`- 完成时间：${task.finishedAt}`);
  if (task.errorMessage) lines.push(`- 错误：${task.errorMessage}`);
  lines.push('');

  const requirements = task.analysisContext?.requirements ?? [];
  if (requirements.length) {
    lines.push('## 本次匹配的需求依据');
    lines.push('');
    for (const requirement of requirements) {
      lines.push(`- [${requirement.title}](${requirement.url})：${requirement.excerpt}`);
    }
    lines.push('');
  }

  if (task.impactedModules?.length) {
    lines.push('## 影响模块');
    lines.push('');
    for (const module of task.impactedModules.slice(0, 10)) {
      lines.push(`- **${module.name}**（${module.riskLevel}，${module.fileCount} 个文件）：${module.reason}`);
    }
    lines.push('');
  }

  const targets = [...(task.regressionPlan?.targets ?? [])].sort(
    (a, b) => (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9),
  );
  lines.push(`## 回归重点（${targets.length} 项）`);
  lines.push('');
  if (!targets.length) {
    lines.push('当前分析没有生成回归目标。');
    lines.push('');
  }
  for (const target of targets.slice(0, maxTargets)) {
    lines.push(...renderTarget(target, task));
    lines.push('');
  }
  if (targets.length > maxTargets) {
    lines.push(`> 其余 ${targets.length - maxTargets} 项未展开，请到 Impact Flow 页面查看完整清单。`);
    lines.push('');
  }

  const testPlan = buildAnalysisTestPlan(task);
  if (testPlan.modules.length) {
    lines.push('## 建议执行的自动化接口回归');
    lines.push('');
    for (const module of testPlan.modules) {
      lines.push(`### ${module.moduleName}（${module.moduleCode}，${module.priority}）`);
      lines.push('');
      lines.push('```bash');
      lines.push(module.testCommand);
      lines.push('```');
      lines.push('');
      if (module.apiEndpoints.length) lines.push(`- 涉及接口：${module.apiEndpoints.join('；')}`);
      if (module.scenarios.length) {
        lines.push(`- 业务场景：${module.scenarios.slice(0, 8).join('；')}`);
      }
      lines.push('');
    }
  }

  if (task.files?.length) {
    lines.push(`## 变更文件（${task.files.length}）`);
    lines.push('');
    for (const file of task.files.slice(0, 30)) {
      lines.push(`- \`${file.path}\` +${file.additions} / -${file.deletions}`);
    }
    if (task.files.length > 30) lines.push(`- … 另有 ${task.files.length - 30} 个文件`);
    lines.push('');
  }

  if (task.analysisContext?.relevance) {
    const relevance = task.analysisContext.relevance;
    lines.push('## 变更相关性');
    lines.push('');
    lines.push(
      `- 业务相关 ${relevance.businessRelevant}，技术验证 ${relevance.technicalValidation}，忽略 ${relevance.ignored}，待确认 ${relevance.needsReview}`,
    );
    lines.push('');
  }

  if (task.regressionPlan?.unknowns?.length) {
    lines.push('## 待确认问题');
    lines.push('');
    for (const unknown of task.regressionPlan.unknowns.slice(0, 10)) {
      lines.push(`- ${unknown}`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('_由 Impact Flow 自动生成；请结合业务变更说明判断，不要只依赖静态分析结论。_');
  lines.push('');
  return lines.join('\n');
}

function renderTarget(target: RegressionTarget, task: AnalysisTask): string[] {
  const lines: string[] = [];
  const feedback = task.regressionFeedback?.find((item) => item.targetId === target.id);
  const feedbackText = feedback
    ? feedback.decision === 'CONFIRMED'
      ? '已确认'
      : '已排除'
    : '待确认';
  lines.push(`### [${target.priority}] ${target.businessScenario || target.title}（${feedbackText}）`);
  lines.push('');
  if (target.businessModules?.length) {
    lines.push(
      `- 业务模块：${target.businessModules.map((module) => `${module.name}（${module.code}）`).join('、')}`,
    );
  }
  if (target.businessScenario && target.businessScenario !== target.title) {
    lines.push(`- 技术主题：${target.title}`);
  }
  if (target.targetType) lines.push(`- 对象：${target.targetType}`);
  if (target.scope) lines.push(`- 范围：${target.scope}`);
  if (target.reason) lines.push(`- 原因：${target.reason}`);
  if (target.entryPoints?.length) {
    lines.push(`- 入口：${target.entryPoints.slice(0, 5).join('、')}`);
  }
  if (target.verificationPoints?.length) {
    lines.push('- 验证点：');
    for (const point of target.verificationPoints.slice(0, 5)) lines.push(`  - ${point}`);
  }
  if (target.steps?.length) {
    lines.push('- 建议步骤：');
    for (const step of target.steps.slice(0, 5)) lines.push(`  - ${step}`);
  }
  if (target.relatedTests?.length) {
    lines.push(`- 相关测试：${target.relatedTests.slice(0, 5).join('、')}`);
  }
  if (target.automatedTestPaths?.length) {
    lines.push(`- 归属自动化测试：${target.automatedTestPaths.slice(0, 8).join('、')}`);
  }
  return lines;
}
