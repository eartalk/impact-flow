<script setup lang="ts">
import { onMounted, ref } from "vue";
import type { QualityReport } from "@impact-flow/contracts";
import { api } from "../api";

const report = ref<QualityReport | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
const days = ref<string>("");

async function load() {
  loading.value = true;
  error.value = null;
  try {
    report.value = await api.getQualityReport(days.value ? Number(days.value) : undefined);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : "质量报告加载失败";
  } finally {
    loading.value = false;
  }
}

function pct(value: number | null) {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function ms(value: number | null) {
  return value === null ? "—" : `${(value / 1000).toFixed(1)}s`;
}

function entries(value: Record<string, number>) {
  return Object.entries(value).sort((a, b) => b[1] - a[1]);
}

onMounted(load);
</script>

<template>
  <section class="quality-page">
    <header class="quality-header">
      <div>
        <h1>质量概览</h1>
        <p>分析任务、回归目标反馈和自动巡检的当前快照。</p>
      </div>
      <div class="quality-filter">
        <select v-model="days" @change="load">
          <option value="">全量</option>
          <option value="7">最近 7 天</option>
          <option value="30">最近 30 天</option>
        </select>
        <button type="button" :disabled="loading" @click="load">
          {{ loading ? "加载中…" : "刷新" }}
        </button>
      </div>
    </header>

    <p v-if="error" class="quality-error">{{ error }}</p>
    <p v-else-if="loading && !report" class="quality-loading">正在加载质量快照…</p>

    <template v-if="report">
      <div class="quality-cards">
        <article>
          <span>分析任务</span>
          <strong>{{ report.analyses.total }}</strong>
          <small>成功 {{ report.analyses.byStatus.SUCCESS ?? 0 }}</small>
        </article>
        <article>
          <span>分析成功率</span>
          <strong>{{ pct(report.analyses.successRate) }}</strong>
          <small>平均 {{ ms(report.analyses.avgDurationMs) }} · P95 {{ ms(report.analyses.p95DurationMs) }}</small>
        </article>
        <article>
          <span>回归目标</span>
          <strong>{{ report.regressionTargets.total }}</strong>
          <small>平均每次 {{ report.regressionTargets.averagePerAnalysis ?? "—" }} 条</small>
        </article>
        <article>
          <span>反馈确认率</span>
          <strong>{{ pct(report.regressionTargets.feedback.decisionRate) }}</strong>
          <small>确认 {{ report.regressionTargets.feedback.confirmed }} · 排除 {{ report.regressionTargets.feedback.excluded }} · 待确认 {{ report.regressionTargets.feedback.pending }}</small>
        </article>
        <article>
          <span>业务模块归属率</span>
          <strong>{{ pct(report.businessAttribution.attributionRate) }}</strong>
          <small>{{ report.businessAttribution.targetsWithBusinessModules }} 个回归目标已归属模块 · {{ report.businessAttribution.targetsWithAutomatedTests }} 个有自动化测试</small>
        </article>
        <article>
          <span>巡检成功率</span>
          <strong>{{ pct(report.inspections.successRate) }}</strong>
          <small>{{ report.inspections.total }} 次巡检</small>
        </article>
        <article>
          <span>当前失败服务</span>
          <strong>{{ report.projects.failing.length }}</strong>
          <small>共 {{ report.projects.total }} 个服务</small>
        </article>
      </div>

      <div class="quality-grid">
        <section class="quality-panel">
          <h2>回归目标分布</h2>
          <dl>
            <div v-for="[key, count] in entries(report.regressionTargets.byPriority)" :key="`p-${key}`">
              <dt>优先级 {{ key }}</dt><dd>{{ count }}</dd>
            </div>
            <div v-for="[key, count] in entries(report.regressionTargets.byConfidence)" :key="`c-${key}`">
              <dt>置信度 {{ key }}</dt><dd>{{ count }}</dd>
            </div>
            <div v-for="[key, count] in entries(report.regressionTargets.byCoverageStatus)" :key="`s-${key}`">
              <dt>覆盖状态 {{ key }}</dt><dd>{{ count }}</dd>
            </div>
            <div v-for="[key, count] in entries(report.businessAttribution.byModule)" :key="`m-${key}`">
              <dt>业务模块 {{ key }}</dt><dd>{{ count }}</dd>
            </div>
          </dl>
        </section>
        <section class="quality-panel">
          <h2>巡检失败原因</h2>
          <p v-if="!report.inspections.topErrors.length" class="quality-muted">没有失败巡检记录。</p>
          <ol v-else class="quality-errors">
            <li v-for="item in report.inspections.topErrors" :key="item.message ?? 'unknown'">
              <span>×{{ item.count }}</span>
              <code>{{ (item.message ?? "未知错误").replace(/\s+/g, " ").slice(0, 220) }}</code>
            </li>
          </ol>
        </section>
        <section class="quality-panel quality-panel-wide">
          <h2>当前失败服务</h2>
          <p v-if="!report.projects.failing.length" class="quality-muted">所有服务巡检正常。</p>
          <ul v-else class="quality-failing">
            <li v-for="item in report.projects.failing" :key="item.code">
              <strong>{{ item.code }}</strong>
              <code>{{ (item.error ?? "未知错误").replace(/\s+/g, " ").slice(0, 280) }}</code>
            </li>
          </ul>
        </section>
      </div>
      <p class="quality-timestamp">快照生成于 {{ report.generatedAt }}</p>
    </template>
  </section>
</template>

<style scoped>
.quality-page { color: #344353; }
.quality-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; margin-bottom: 18px; }
.quality-header h1 { margin: 0 0 6px; font-size: 22px; font-weight: 600; }
.quality-header p { margin: 0; color: #8a9099; font-size: 12px; }
.quality-filter { display: flex; align-items: center; gap: 8px; }
.quality-filter select, .quality-filter button { padding: 6px 12px; border: 1px solid #d6dce5; border-radius: 5px; background: #fff; color: #526174; font-size: 12px; }
.quality-filter button { cursor: pointer; color: #1769e8; border-color: #b8d4f5; }
.quality-error { color: #c9302c; font-size: 13px; }
.quality-loading { color: #8a9099; font-size: 13px; }
.quality-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; }
.quality-cards article { display: flex; flex-direction: column; gap: 8px; padding: 18px 20px; border: 1px solid #e7ecf3; border-radius: 8px; background: #fff; }
.quality-cards span { color: #7b8798; font-size: 12px; }
.quality-cards strong { color: #263548; font-size: 26px; line-height: 1; }
.quality-cards small { color: #8b95a1; font-size: 11px; line-height: 1.5; }
.quality-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-top: 16px; }
.quality-panel { padding: 18px 20px; border: 1px solid #e7ecf3; border-radius: 8px; background: #fff; min-width: 0; }
.quality-panel h2 { margin: 0 0 14px; color: #40506a; font-size: 14px; font-weight: 600; }
.quality-panel-wide { grid-column: 1 / -1; }
.quality-panel dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 18px; margin: 0; }
.quality-panel dl div { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 0; border-bottom: 1px solid #f0f3f7; font-size: 12px; }
.quality-panel dt { color: #7b8798; }
.quality-panel dd { margin: 0; color: #344353; font-weight: 600; }
.quality-muted { margin: 0; color: #8a9099; font-size: 12px; }
.quality-errors { margin: 0; padding: 0; list-style: none; display: grid; gap: 12px; }
.quality-errors li { display: grid; grid-template-columns: 48px minmax(0, 1fr); gap: 10px; font-size: 12px; }
.quality-errors span { color: #c9302c; font-weight: 600; }
.quality-errors code, .quality-failing code { color: #7b8798; font-family: var(--font-mono, monospace); font-size: 11px; word-break: break-word; white-space: pre-wrap; }
.quality-failing { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.quality-failing li { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 12px; font-size: 12px; }
.quality-timestamp { margin: 14px 0 0; color: #a3abb5; font-size: 11px; }
@media (max-width: 900px) {
  .quality-grid { grid-template-columns: 1fr; }
  .quality-header { flex-direction: column; }
}
</style>
