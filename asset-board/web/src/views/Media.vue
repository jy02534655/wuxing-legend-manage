<template>
  <div>
    <!-- ── 覆盖度看板（AB-PLAN-34 / AB-REQ-38 / A140：只读复算，不写任何文件）── -->
    <el-card shadow="never" class="cov">
      <div class="cov-head">
        <div class="cov-head__left">
          <span class="cov-title">素材覆盖度看板</span>
          <el-tag size="small" type="info" effect="plain">只读</el-tag>
          <span class="sub">按 /api/assets · /api/media · /api/validate 真实数据复算；全量口径，不随下方浏览筛选变化</span>
        </div>
        <div class="cov-head__right">
          <span v-if="coverageAt" class="sub">复算于 {{ coverageAt }}</span>
          <el-button size="small" :loading="covLoading" @click="loadCoverage">重新复算</el-button>
        </div>
      </div>
      <el-alert v-if="covError" :title="'覆盖度复算失败：' + covError" type="error" :closable="false" show-icon />
      <div v-if="coverage" class="cov-grid">
        <div v-for="g in coverage.groups" :key="g.key" class="cov-cell" :data-group="g.key" :data-reason="g.reason">
          <div class="cov-cell__top">
            <span class="cov-cell__name">{{ g.label }}</span>
            <span class="cov-cell__layer">{{ g.layer }}</span>
          </div>
          <div class="cov-cell__nums">
            <b>{{ g.hit }}</b><span class="sep"> / </span>{{ g.total }}
            <span class="cov-rate" :class="rateClass(g.rate)">{{ g.rateText }}</span>
          </div>
          <el-progress :percentage="Math.round(g.rate * 1000) / 10" :stroke-width="8" :show-text="false" :color="rateColor(g.rate)" />
          <div class="cov-cell__miss">
            <template v-if="g.missing">
              <span class="miss-chip">缺图 {{ g.missing }}</span>
              <el-tag size="small" type="warning" effect="plain">{{ g.reason }}</el-tag>
              <span class="sub">{{ reasonLabel(g.reason) }}</span>
            </template>
            <span v-else class="ok-text">无缺图</span>
          </div>
          <div v-if="g.missing" class="cov-cell__attr sub">
            源数据缺失 {{ g.attribution.source_missing }} · 索引未命中/文件缺失 {{ g.attribution.index_miss }}
          </div>
          <!-- 缺图显式占位：只标原因与编号，不借用其他图片冒充 -->
          <div v-if="g.samples.length" class="cov-samples">
            <div v-for="s in g.samples" :key="s.biz_key" class="ph" :title="`缺图占位 · ${g.reason} · ${attributionLabel(s.attribution)}`">
              <span class="ph__icon">▧</span>
              <span class="ph__text">{{ g.reason }}</span>
              <span class="ph__key">#{{ s.biz_key }}</span>
            </div>
          </div>
          <div v-if="g.baseline" class="cov-cell__base sub" :class="g.baselineOk ? 'base-ok' : 'base-diff'">
            {{ g.baselineOk ? '✓ 与复算基线一致' : `≠ 基线 ${g.baseline.hit}/${g.baseline.total}` }}
            <span class="muted">（{{ g.baseline.note }}）</span>
          </div>
        </div>
      </div>
      <div v-if="coverage" class="cov-foot sub">
        合计 {{ coverage.totals.hit }} / {{ coverage.totals.total }}（{{ coverage.totals.rateText }}），缺图 {{ coverage.totals.missing }}；
        素材索引 {{ coverage.mediaIndex.total }} 个文件（npc_face {{ coverage.mediaIndex.npc_face }} · monster_face {{ coverage.mediaIndex.monster_face }}）。
        缺图原因：no_icon 图标缺失 · no_face 头像缺失 · no_atlas 图集缺失 · missing_media 引用文件缺失。
      </div>
    </el-card>

    <!-- ── 缺图归因（/api/validate 的 missing_media）── -->
    <el-card shadow="never" class="mm">
      <div class="cov-head">
        <div class="cov-head__left">
          <span class="cov-title">缺图归因 · missing_media</span>
          <el-tag size="small" type="warning" effect="plain">{{ missingMedia.total }} 条</el-tag>
          <span class="sub">{{ byCategoryText(missingMedia.byCategory) }}（字段：{{ byFieldText(missingMedia.byField) }}）</span>
        </div>
        <div class="cov-head__right">
          <el-button size="small" :disabled="!mmFiltered.length" @click="copyMissing">复制清单</el-button>
          <el-button size="small" type="primary" :disabled="!mmFiltered.length" @click="exportMissingCsv">导出 CSV</el-button>
        </div>
      </div>
      <el-alert :title="MISSING_MEDIA_NOTICE" type="warning" :closable="false" show-icon />
      <div class="row" style="margin: 8px 0">
        <el-radio-group v-model="mmCategory" size="small">
          <el-radio-button label="">全部 {{ missingMedia.total }}</el-radio-button>
          <el-radio-button v-for="(n, c) in missingMedia.byCategory" :key="c" :label="c">{{ c }} {{ n }}</el-radio-button>
        </el-radio-group>
        <el-select v-model="mmReason" size="small" style="width: 190px">
          <el-option label="全部原因" value="" />
          <el-option v-for="r in mmReasons" :key="r" :label="`${r} ${reasonLabel(r)}`" :value="r" />
        </el-select>
        <el-input v-model="mmQ" size="small" placeholder="按 biz_key / 原始路径筛选" style="width: 220px" clearable />
        <span class="sub">显示 {{ mmFiltered.length }} / {{ missingMedia.total }} 条</span>
      </div>
      <el-table :data="mmFiltered" size="small" max-height="280" empty-text="没有符合条件的缺图记录">
        <el-table-column prop="category" label="分类" width="100" />
        <el-table-column prop="biz_key" label="biz_key" width="90" />
        <el-table-column prop="field" label="字段" width="80" />
        <el-table-column label="原始路径（res://）" min-width="300">
          <template #default="{ row }"><code class="res">{{ row.res_path || '—' }}</code></template>
        </el-table-column>
        <el-table-column label="原因" width="150">
          <template #default="{ row }">
            <el-tag size="small" type="warning" effect="plain">{{ row.reason }}</el-tag>
            <span class="sub"> {{ reasonLabel(row.reason) }}</span>
          </template>
        </el-table-column>
      </el-table>
      <div class="sub" style="margin-top: 6px">
        归因说明：missing_media = 资产引用的 res:// 文件在磁盘上不存在（真实缺文件）；R 层未命中头像/图标见上方分组的
        「源数据缺失」（image / npc_image 为空，无索引可查）与「索引未命中/文件缺失」（有索引但 manifest 未命中或文件不存在）两类。
      </div>
    </el-card>

    <el-card shadow="never" class="bar">
      <div class="row">
        <el-radio-group v-model="kind" size="small" @change="reload">
          <el-radio-button label="">全部</el-radio-button>
          <el-radio-button label="sprite_strip">序列帧</el-radio-button>
          <el-radio-button label="tileset">地图瓦片</el-radio-button>
          <el-radio-button label="portrait">头像</el-radio-button>
          <el-radio-button label="icon">图标</el-radio-button>
        </el-radio-group>
        <el-select v-model="group" placeholder="分组" style="width: 150px" clearable @change="reload">
          <el-option label="怪物 enemy" value="enemy" />
          <el-option label="NPC npc" value="npc" />
          <el-option label="玩家 player" value="player" />
          <el-option label="地图 map" value="map" />
          <el-option label="怪物头像 monster_face" value="monster_face" />
          <el-option label="NPC 头像 npc_face" value="npc_face" />
          <el-option label="道具图标 item_icon" value="item_icon" />
          <el-option label="技能图标 skill_icon" value="skill_icon" />
        </el-select>
        <el-input v-model="q" placeholder="按名称搜索" style="width: 220px" clearable @keyup.enter="reload" @clear="reload" />
        <el-button type="primary" @click="reload">搜索</el-button>
        <el-checkbox v-model="unusedOnly" @change="onUnusedToggle">未引用素材</el-checkbox>
        <span class="total" style="margin-left: auto">共 {{ total }} 个</span>
      </div>
    </el-card>

    <!-- ── 未引用素材筛选与引用溯源（AB-PLAN-64 / AT，只读；端点未挂载时平缓降级）── -->
    <el-card v-if="unusedOnly" shadow="never" class="unused">
      <div class="cov-head">
        <div class="cov-head__left">
          <span class="cov-title">未引用素材</span>
          <el-tag size="small" type="info" effect="plain">只读 · 溯源</el-tag>
          <span class="sub">按 media + asset_relation 复算；与覆盖度 / 缺图归因互不干扰</span>
        </div>
        <div class="cov-head__right">
          <el-button size="small" :loading="unusedLoading" @click="loadUnused">重新复算</el-button>
        </div>
      </div>
      <el-alert v-if="unusedStatus !== 'ready'" :title="unusedFallbackMessage(unusedStatus)" type="info" :closable="false" show-icon />
      <template v-else>
        <div class="row" style="margin: 8px 0">
          <el-select v-model="unusedGroup" size="small" placeholder="全部未引用分组" clearable style="width: 190px" @change="reloadUnused">
            <el-option v-for="g in unusedGroups" :key="g.key" :label="`${g.key}（${g.count}）`" :value="g.key" />
          </el-select>
          <el-input v-model="unusedQ" size="small" placeholder="按路径 / 素材名筛选" style="width: 240px" clearable @keyup.enter="reloadUnused" @clear="reloadUnused" />
          <span class="sub">显示 {{ unusedFiltered.length }} / 本页 {{ unusedItems.length }} 条，项目未引用共 {{ unusedTotal }} 条（{{ reasonSummaryText }}）</span>
        </div>
        <el-table :data="unusedFiltered" size="small" max-height="420" empty-text="当前筛选下没有未引用素材">
          <el-table-column type="expand">
            <template #default="{ row }">
              <div class="sub" style="white-space: normal">引用溯源：{{ traceHint(row) }}</div>
              <div class="sub">media_id：{{ row.media_id }} · asset_id：{{ row.asset_id || '—' }} · group：{{ row.group }}</div>
            </template>
          </el-table-column>
          <el-table-column prop="path" label="素材路径" min-width="280" show-overflow-tooltip />
          <el-table-column prop="group" label="分组" width="140" />
          <el-table-column label="未引用原因" width="190">
            <template #default="{ row }">
              <el-tag size="small" type="warning" effect="plain">{{ row.reason }}</el-tag>
              <span class="sub"> {{ reasonLabel(row.reason) }}</span>
            </template>
          </el-table-column>
        </el-table>
        <div class="pager">
          <el-pagination v-model:current-page="unusedPage" :page-size="unusedLimit" :total="unusedTotal"
            layout="prev, pager, next, jumper" @current-change="loadUnused" />
        </div>
      </template>
    </el-card>

    <template v-if="!unusedOnly">
    <div class="grid">
      <el-card v-for="m in items" :key="m.id" shadow="hover" class="cell" :body-style="{ padding: '8px' }" @click="preview = m">
        <div class="thumb">
          <img v-if="!broken[m.id]" :src="mediaUrl(m.path)" loading="lazy" :alt="m.meta.name" @error="broken[m.id] = true" />
          <div v-else class="ph ph--big" title="图片加载失败，显式占位不冒充">
            <span class="ph__icon">▧</span>
            <span class="ph__text">缺图 · load_error</span>
          </div>
        </div>
        <div class="name">{{ m.meta.name || m.path }}</div>
        <div class="sub">{{ m.kind }}<span v-if="m.meta.actions"> · {{ m.meta.actions.join('/') }}</span></div>
        <div class="actions">
          <el-button v-if="m.asset" size="small" type="primary" link @click.stop="editAsset(m.asset)">编辑属性 → {{ m.asset.name }}</el-button>
        </div>
      </el-card>
    </div>

    <div class="pager">
      <el-pagination v-model:current-page="page" :page-size="limit" :total="total" layout="prev, pager, next, jumper" @current-change="load" />
    </div>
    </template>

    <el-dialog v-model="previewOpen" :title="preview ? `${preview.meta.name || preview.path}` : ''" width="840px" @closed="stopAnim">
      <div v-if="preview" class="preview">
        <div class="stage">
          <img :src="mediaUrl(animSrc)" :alt="preview.meta.name" />
          <div v-if="anim.frames.length > 1" class="anim-bar">
            <el-radio-group v-model="anim.action" size="small" @change="switchAction">
              <el-radio-button v-for="a in anim.actions" :key="a.action" :label="a.action">{{ a.action }}</el-radio-button>
            </el-radio-group>
            <el-button size="small" type="primary" @click="togglePlay">{{ anim.playing ? '暂停' : '播放' }}</el-button>
            <el-button size="small" @click="stepFrame(-1)">‹</el-button>
            <el-button size="small" @click="stepFrame(1)">›</el-button>
            <span class="sub">{{ anim.idx + 1 }} / {{ anim.frames.length }} 帧</span>
            <el-select v-model="anim.fps" size="small" style="width: 92px" @change="restartTimer">
              <el-option :value="4" label="4 fps" />
              <el-option :value="6" label="6 fps" />
              <el-option :value="8" label="8 fps" />
              <el-option :value="12" label="12 fps" />
            </el-select>
          </div>
          <div v-else class="sub" style="margin-top: 6px">静态图（非序列帧，或该动作只有 1 帧）</div>
        </div>
        <pre class="meta">{{ JSON.stringify(preview.meta, null, 2) }}</pre>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, qs, mediaUrl } from '../api.js';
import {
  COVERAGE_GROUPS, MISSING_MEDIA_NOTICE, buildCoverage, filterMissingMedia,
  reasonLabel, attributionLabel, missingMediaToCsv, missingMediaToText, byCategoryText,
} from '../lib/mediaCoverage.js';
import {
  filterUnusedMedia, unusedGroupOptions, summarizeUnused, traceHint, unusedFallbackMessage,
} from '../lib/mediaRefFilter.js';

const router = useRouter();
const kind = ref('');
const group = ref('');
const q = ref('');
const items = ref([]);
const total = ref(0);
const page = ref(1);
const limit = ref(60);
const preview = ref(null);
const broken = reactive({});
const previewOpen = computed({
  get: () => !!preview.value,
  set: (v) => { if (!v) preview.value = null; },
});

// ── 覆盖度看板（只读；数据来自 /api/assets · /api/media · /api/validate）──
const COVERAGE_COLUMNS = 'image,npc_image,item_id,monster_id,map_pack_id,skill_id';
const coverage = ref(null);
const covLoading = ref(false);
const covError = ref('');
const coverageAt = ref('');
const mmCategory = ref('');
const mmReason = ref('');
const mmQ = ref('');

// ── 未引用素材（只读取 /media-refs/media/unused；未挂载时平缓降级）──
const unusedOnly = ref(false);
const unusedStatus = ref('pending');
const unusedLoading = ref(false);
const unusedItems = ref([]);
const unusedTotal = ref(0);
const unusedPage = ref(1);
const unusedLimit = ref(60);
const unusedGroup = ref('');
const unusedQ = ref('');
const unusedGroups = computed(() => unusedGroupOptions(unusedItems.value));
const unusedFiltered = computed(() => filterUnusedMedia(unusedItems.value, { group: unusedGroup.value, q: unusedQ.value }));
const unusedSummary = computed(() => summarizeUnused(unusedItems.value));
const reasonSummaryText = computed(() => Object.entries(unusedSummary.value.byReason)
  .map(([k, v]) => `${k} ${v}`).join(' · ') || '无原因记录');

async function loadCoverage() {
  covLoading.value = true;
  covError.value = '';
  try {
    const [mediaAll, validate, ...assetPages] = await Promise.all([
      api('/media'),
      api('/validate?code=missing_media'),
      ...COVERAGE_GROUPS.map((g) => api('/assets' + qs({ category: g.key, columns: COVERAGE_COLUMNS }))),
    ]);
    const assets = {};
    COVERAGE_GROUPS.forEach((g, i) => { assets[g.key] = (assetPages[i] && assetPages[i].items) || []; });
    coverage.value = buildCoverage({
      assets,
      media: (mediaAll && mediaAll.items) || [],
      issues: (validate && validate.issues) || [],
    });
    coverageAt.value = new Date().toLocaleTimeString();
  } catch (e) {
    covError.value = e.message || String(e);
  } finally {
    covLoading.value = false;
  }
}

const missingMedia = computed(() => (coverage.value ? coverage.value.missingMedia : { rows: [], total: 0, byCategory: {}, byField: {}, byReason: {} }));
const mmReasons = computed(() => Object.keys(missingMedia.value.byReason || {}));
const mmFiltered = computed(() => filterMissingMedia(missingMedia.value.rows, {
  category: mmCategory.value, reason: mmReason.value, q: mmQ.value,
}));
const byFieldText = (byField) => Object.entries(byField || {}).map(([k, v]) => `${k} ${v}`).join(' · ') || '无';

function rateColor(r) { return r >= 0.95 ? '#67c23a' : (r >= 0.6 ? '#e6a23c' : '#f56c6c'); }
function rateClass(r) { return r >= 0.95 ? 'rate-high' : (r >= 0.6 ? 'rate-mid' : 'rate-low'); }

function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportMissingCsv() {
  const rows = mmFiltered.value;
  if (!rows.length) return;
  const stamp = new Date().toISOString().slice(0, 10);
  downloadText(`missing_media-${stamp}.csv`, missingMediaToCsv(rows), 'text/csv;charset=utf-8');
  ElMessage.success(`已导出 ${rows.length} 条 missing_media（只读清单，未改动游戏仓）`);
}

async function copyMissing() {
  const rows = mmFiltered.value;
  if (!rows.length) return;
  const text = missingMediaToText(rows);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    ElMessage.success(`已复制 ${rows.length} 条清单`);
  } catch (e) {
    ElMessage.error('复制失败：' + (e.message || e));
  }
}

// ── 序列帧播放（动作切换 × 逐帧 / 定时播放）──
const anim = reactive({ action: '', actions: [], frames: [], idx: 0, playing: false, fps: 8 });
let timer = null;
const animSrc = computed(() => (anim.frames.length ? anim.frames[anim.idx] : (preview.value ? preview.value.path : '')));

function restartTimer() {
  clearInterval(timer);
  timer = null;
  if (anim.playing && anim.frames.length > 1) {
    timer = setInterval(() => { anim.idx = (anim.idx + 1) % anim.frames.length; }, 1000 / anim.fps);
  }
}
function stopAnim() { clearInterval(timer); timer = null; anim.playing = false; }
function togglePlay() {
  if (anim.frames.length < 2) return;
  anim.playing = !anim.playing;
  restartTimer();
}
function stepFrame(d) {
  if (!anim.frames.length) return;
  anim.playing = false;
  restartTimer();
  anim.idx = (anim.idx + d + anim.frames.length) % anim.frames.length;
}
function switchAction(name) {
  const hit = anim.actions.find((a) => a.action === name);
  if (!hit) return;
  anim.frames = hit.frames;
  anim.idx = 0;
  restartTimer();
}
async function loadFrames(m) {
  stopAnim();
  anim.actions = [];
  anim.frames = [];
  anim.idx = 0;
  if (!m || m.kind !== 'sprite_strip') return;
  try {
    const d = await api('/media/frames?path=' + encodeURIComponent(m.path));
    anim.actions = d.actions || [];
    const hit = anim.actions.find((a) => a.action === (d.default_action || 'idle')) || anim.actions[0];
    anim.action = hit ? hit.action : '';
    anim.frames = hit ? hit.frames : (d.frames || []);
    anim.idx = 0;
    if (anim.frames.length > 1) { anim.playing = true; restartTimer(); }
  } catch { /* 取不到帧列表就退回静态图 */ }
}
watch(preview, (m) => { if (m) loadFrames(m); else stopAnim(); });

async function loadUnused() {
  unusedLoading.value = true;
  try {
    const d = await api('/media-refs/media/unused' + qs({
      group: unusedGroup.value,
      q: unusedQ.value,
      page: unusedPage.value,
      limit: unusedLimit.value,
    }));
    unusedItems.value = d.items || [];
    unusedTotal.value = d.total || 0;
    unusedStatus.value = 'ready';
  } catch {
    // 端点未挂载（404）或暂不可用：不弹错、不覆盖 P/AF 的覆盖度与缺图归因结果
    unusedItems.value = [];
    unusedTotal.value = 0;
    unusedStatus.value = 'pending';
  } finally {
    unusedLoading.value = false;
  }
}
function reloadUnused() { unusedPage.value = 1; loadUnused(); }
function onUnusedToggle(v) { if (v) loadUnused(); }

async function load() {
  try {
    const d = await api('/media' + qs({ kind: kind.value, group: group.value, q: q.value, page: page.value, limit: limit.value }));
    items.value = d.items;
    total.value = d.total;
  } catch (e) { ElMessage.error(e.message); }
}
function reload() { page.value = 1; load(); }

// 素材卡片上的「编辑属性」→ 对应道具 / 怪物 / 地图的详情页（按名称或 Idx 已由 /api/media 匹配好）
function editAsset(a) {
  const base = { item: '/items', monster: '/monsters', map: '/maps' }[a.category];
  router.push(base ? `${base}/${a.id}` : `/catalog/${a.category}/${a.id}`);
}

onMounted(() => { load(); loadCoverage(); });
</script>

<style scoped>
.unused { margin-bottom: 12px; }
.cov-head { display: flex; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.cov-head__left { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.cov-head__right { display: flex; gap: 8px; align-items: center; }
.cov-title { font-size: 14px; font-weight: 700; }
.cov-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px; margin-top: 10px; }
.cov-cell { border: 1px solid var(--border); border-radius: 6px; padding: 10px; background: var(--bg-tertiary); }
.cov-cell__top { display: flex; justify-content: space-between; gap: 6px; align-items: baseline; }
.cov-cell__name { font-size: 13px; font-weight: 600; }
.cov-cell__layer { font-size: 11px; color: var(--text-secondary); }
.cov-cell__nums { margin: 6px 0 4px; font-size: 13px; }
.cov-cell__nums b { font-size: 18px; }
.cov-rate { margin-left: 6px; font-weight: 600; }
.rate-high { color: #67c23a; }
.rate-mid { color: #e6a23c; }
.rate-low { color: #f56c6c; }
.cov-cell__miss { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-top: 6px; }
.miss-chip { font-size: 12px; font-weight: 600; color: #b88230; }
.ok-text { font-size: 12px; color: #67c23a; }
.cov-cell__attr { margin-top: 4px; }
.cov-samples { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 6px; }
.ph { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; width: 62px; height: 52px; border: 1px dashed var(--border); border-radius: 4px; color: var(--text-secondary); background: repeating-linear-gradient(45deg, transparent, transparent 6px, rgba(128, 128, 128, 0.08) 6px, rgba(128, 128, 128, 0.08) 12px); font-size: 10px; }
.ph--big { width: 100%; height: 100%; font-size: 12px; }
.ph__icon { font-size: 14px; line-height: 1; }
.ph__text { font-size: 10px; }
.ph__key { font-size: 10px; opacity: 0.8; }
.cov-cell__base { margin-top: 6px; }
.base-ok { color: #67c23a; }
.base-diff { color: #e6a23c; }
.muted { opacity: 0.7; }
.cov-foot { margin-top: 10px; line-height: 1.6; }
.mm { margin-bottom: 12px; }
.res { font-size: 12px; word-break: break-all; }
.bar { margin-bottom: 12px; }
.row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.total { color: var(--text-secondary); font-size: 12px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.cell { cursor: pointer; }
.thumb { height: 120px; display: flex; align-items: center; justify-content: center; background: var(--bg-tertiary); border-radius: 4px; overflow: hidden; }
.thumb img { max-width: 100%; max-height: 120px; image-rendering: pixelated; }
.name { margin-top: 6px; font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sub { color: var(--text-secondary); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.actions { height: 22px; }
.pager { display: flex; justify-content: flex-end; margin-top: 12px; }
.preview { display: flex; gap: 16px; align-items: flex-start; }
.stage { display: flex; flex-direction: column; align-items: center; min-width: 300px; }
.preview img { max-width: 320px; max-height: 380px; background: var(--bg-tertiary); image-rendering: pixelated; }
.anim-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: center; margin-top: 8px; }
.sub { color: var(--text-secondary); font-size: 12px; }
.meta { flex: 1; font-size: 12px; background: var(--bg-tertiary); padding: 10px; border-radius: 4px; overflow: auto; max-height: 420px; margin: 0; }
</style>
