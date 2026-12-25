<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { ElMessage } from "element-plus";
import type { RequirementSourceStatus } from "@impact-flow/contracts";
import { api } from "../api";

const sources = ref<RequirementSourceStatus[]>([]);
const loading = ref(true);
const starting = ref(false);
let pollTimer: number | undefined;

const source = computed(() => sources.value[0] ?? null);
const progressPercent = computed(() => {
  const current = source.value;
  if (!current?.syncTotal) return current?.syncStatus === "SUCCESS" ? 100 : 0;
  return Math.round((current.syncCompleted / current.syncTotal) * 100);
});
const statusText = computed(() => {
  const current = source.value;
  if (!current) return "未接入";
  if (!current.connected) return "未连接";
  if (current.syncStatus === "RUNNING") return "同步中";
  if (current.syncStatus === "FAILED") return "同步失败";
  return "已连接";
});
const statusClass = computed(() => {
  const current = source.value;
  if (current?.syncStatus === "FAILED" || current?.lastError) return "error";
  if (current?.syncStatus === "RUNNING") return "working";
  return current?.connected ? "connected" : "idle";
});

function formatTime(value: string | null | undefined) {
  if (!value) return "尚未同步";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(value.replace(" ", "T")));
}

async function refresh(showError = false) {
  try {
    sources.value = await api.listRequirementSources();
  } catch (error) {
    if (showError) ElMessage.error(error instanceof Error ? error.message : "读取需求源失败");
  } finally {
    loading.value = false;
  }
}

async function startSync() {
  starting.value = true;
  try {
    const result = await api.startDingTalkSync();
    ElMessage.success(result.started ? "已开始后台同步需求文档" : "需求文档正在同步中");
    await refresh();
    poll();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "启动同步失败");
  } finally {
    starting.value = false;
  }
}

function poll() {
  if (pollTimer) window.clearTimeout(pollTimer);
  if (source.value?.syncStatus !== "RUNNING") return;
  pollTimer = window.setTimeout(async () => {
    await refresh();
    if (source.value?.syncStatus === "RUNNING") poll();
    else if (source.value?.syncStatus === "SUCCESS") ElMessage.success("需求文档同步完成");
    else if (source.value?.syncStatus === "FAILED") ElMessage.error(source.value.syncMessage || "需求文档同步失败");
  }, 2000);
}

onMounted(async () => { await refresh(); poll(); });
onUnmounted(() => { if (pollTimer) window.clearTimeout(pollTimer); });
</script>

<template>
  <section class="requirements-view" v-loading="loading">
    <header class="requirements-head">
      <div>
        <span class="requirements-kicker">REQUIREMENT SOURCES</span>
        <h2>需求文档</h2>
        <p>从钉钉文档同步产品需求，在每次代码变更分析前检索相关需求片段，作为 AI 分析与回归范围的依据。</p>
      </div>
      <button class="req-sync-action" type="button" :disabled="starting || !source?.connected || source?.syncStatus === 'RUNNING'" @click="startSync">
        {{ source?.syncStatus === 'RUNNING' ? '同步中…' : starting ? '启动中…' : '同步需求文档' }}
      </button>
    </header>

    <section v-if="source" class="requirement-source-card">
      <div class="requirement-source-top">
        <div>
          <strong>{{ source.name }}</strong>
          <small>钉钉文档 MCP · 产品设计文件夹</small>
        </div>
        <span class="requirement-state" :class="statusClass"><i></i>{{ statusText }}</span>
      </div>

      <div class="requirement-metrics">
        <article>
          <span>需求文档</span>
          <strong>{{ source.documentCount }}</strong>
        </article>
        <article>
          <span>已授权工具</span>
          <strong>{{ source.tools?.length ?? 0 }}</strong>
        </article>
        <article>
          <span>最近同步</span>
          <strong class="time">{{ formatTime(source.lastSyncedAt) }}</strong>
        </article>
      </div>

      <div v-if="source.syncStatus === 'RUNNING'" class="requirement-progress">
        <div class="requirement-progress-line">
          <span>{{ source.syncMessage || '正在同步…' }}</span>
          <b>{{ progressPercent }}%</b>
        </div>
        <div class="requirement-progress-bar"><i :style="{ width: `${progressPercent}%` }"></i></div>
      </div>
      <p v-else-if="source.lastError" class="requirement-error">{{ source.lastError }}</p>
      <p v-else class="requirement-sync-note">{{ source.syncMessage || '最近一次需求同步成功' }}</p>
    </section>

    <section class="requirement-help">
      <h3>分析时如何使用需求</h3>
      <ol>
        <li>根据业务模块、提交说明和变更文件名检索需求文档。</li>
        <li>只取最相关的需求片段和原文链接进入 AI 上下文，不把整份文档发给模型。</li>
        <li>报告中展示「本次匹配的需求依据」，AI 需要引用需求原文并说明本次改动与需求的关系。</li>
        <li>未匹配到需求时明确显示「未匹配到需求文档」，不编造依据。</li>
      </ol>
    </section>
  </section>
</template>

<style scoped>
.requirements-view { max-width: 960px; margin: 0 auto; padding: 34px 28px 60px; color: #263445; }
.requirements-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; margin-bottom: 22px; }
.requirements-kicker { font: 700 10px/1.4 var(--font-mono); letter-spacing: .1em; color: #7a8795; }
.requirements-head h2 { margin: 8px 0 8px; font: 600 24px/1.3 var(--font-ui); }
.requirements-head p { margin: 0; max-width: 610px; color: #687889; font-size: 13px; line-height: 1.8; }
.req-sync-action { height: 38px; padding: 0 18px; flex-shrink: 0; color: #fff; background: var(--primary); border-radius: 4px; border: 1px solid var(--primary); font-size: 13px; }
.req-sync-action:disabled { opacity: .5; cursor: not-allowed; }
.requirement-source-card { padding: 22px 24px; background: #fff; border: 1px solid #dbe4ed; border-radius: 5px; }
.requirement-source-top { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.requirement-source-top strong { display: block; font-size: 17px; }
.requirement-source-top small { display: block; margin-top: 5px; color: #7c8997; font-size: 12px; }
.requirement-state { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; background: #eef3f7; color: #647586; font-size: 12px; }
.requirement-state i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.requirement-state.connected { color: #23845f; background: #eaf7f1; }
.requirement-state.working { color: #376a9d; background: #eaf3fc; }
.requirement-state.error { color: #a54c43; background: #fbeceb; }
.requirement-metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 20px; }
.requirement-metrics article { padding: 12px 14px; background: #f7fafc; border: 1px solid #e6edf3; border-radius: 3px; }
.requirement-metrics span { display: block; color: #7a8795; font-size: 11px; }
.requirement-metrics strong { display: block; margin-top: 6px; color: #2b4056; font-size: 22px; font-weight: 600; }
.requirement-metrics .time { font-size: 14px; font-weight: 500; }
.requirement-progress { margin-top: 18px; }
.requirement-progress-line { display: flex; justify-content: space-between; margin-bottom: 7px; color: #5b6d80; font-size: 12px; }
.requirement-progress-bar { height: 6px; background: #e9f0f7; border-radius: 5px; overflow: hidden; }
.requirement-progress-bar i { display: block; height: 100%; background: var(--primary); transition: width .25s ease; }
.requirement-sync-note, .requirement-error { margin: 16px 0 0; font-size: 12px; color: #6e7d8c; }
.requirement-error { color: #a54c43; }
.requirement-help { margin-top: 24px; padding: 20px 24px; background: #fbfdff; border: 1px solid #e1eaf3; border-radius: 4px; }
.requirement-help h3 { margin: 0 0 10px; font-size: 14px; }
.requirement-help ol { margin: 0; padding-left: 20px; color: #667687; font-size: 12px; line-height: 1.9; }
</style>
