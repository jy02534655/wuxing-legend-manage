<template>
  <el-dialog
    :model-value="modelValue"
    title="常用向导（只写草稿，去发布页二次确认）"
    width="min(960px, 96vw)"
    top="5vh"
    :close-on-click-modal="false"
    append-to-body
    destroy-on-close
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-loading="loading" class="qw">
      <el-alert v-if="readOnly" type="warning" :closable="false" show-icon title="只读分类不提供向导写入口" style="margin-bottom: 10px" />
      <el-alert v-else type="info" :closable="false" show-icon
        title="两步发布：向导只生成结构化草稿并保存草稿，随后到「系统 → 发布回写」确认 diff 并二次确认发布，不直接写回源文件。" style="margin-bottom: 10px" />

      <el-radio-group v-model="wizard" :disabled="readOnly" class="qw-types">
        <el-radio-button v-for="w in TYPES" :key="w.key" :value="w.key">{{ w.name }}</el-radio-button>
      </el-radio-group>
      <div class="qw-desc">{{ currentWizard.description }}</div>

      <el-steps :active="step" simple finish-status="success" class="qw-steps">
        <el-step title="① 选择对象" />
        <el-step title="② 填写参数" />
        <el-step title="③ 草案预览与保存草稿" />
      </el-steps>

      <!-- 步骤 1：选择对象 -->
      <div v-if="step === 0" class="qw-panel">
        <template v-if="wizard === 'add_drop'">
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('original_monster_id', 'original_monster', '目标怪物') }}</span>
            <el-select v-model="form.monsterKey" filterable clearable placeholder="选择怪物（原版怪物）" style="width: 100%">
              <el-option v-for="m in monsterOptions" :key="m.biz_key" :label="`${m.name}（#${m.biz_key}）`" :value="m.biz_key" />
            </el-select>
          </div>
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('drop_set', 'original_drop', '掉落组') }}</span>
            <el-select v-model="form.dropGroupId" filterable clearable :placeholder="dropGroups.length ? '选择该怪物的掉落组' : '该怪物暂无可编辑掉落组'" style="width: 100%">
              <el-option v-for="g in dropGroups" :key="g.id" :label="`${g.name}（drop_set ${g.data && g.data.drop_set}）`" :value="g.id" />
            </el-select>
          </div>
          <div v-if="selectedMonster && !dropGroups.length" class="qw-warn">
            未找到该怪物对应的 original_drop 掉落组。向导不臆造新资产，请先在怪物详情内建立掉落组。
          </div>
        </template>

        <template v-else-if="wizard === 'edit_shop'">
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('shop_id', 'shop', '目标商店') }}</span>
            <el-select v-model="form.shopId" filterable clearable placeholder="选择商店" style="width: 100%">
              <el-option v-for="s in shopOptions" :key="s.id" :label="`${s.name}（${s.biz_key}）`" :value="s.id" />
            </el-select>
          </div>
          <div v-if="selectedShop" class="qw-hint">
            当前商品条目（stock_template）：{{ (selectedShop.data.stock_template || []).length }} 项 ·
            售价倍率 buy_markup：{{ selectedShop.data.buy_markup === undefined ? '源文件无此字段' : selectedShop.data.buy_markup }} ·
            每日限购 daily_limit：{{ selectedShop.data.daily_limit === undefined ? '源文件无此字段' : selectedShop.data.daily_limit }}
          </div>
        </template>

        <template v-else>
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('exp_to_next', 'config', '经验配置条目') }}</span>
            <el-select v-model="form.configKey" filterable clearable placeholder="选择含 exp_to_next 的配置条目" style="width: 100%">
              <el-option v-for="c in expConfigOptions" :key="c.key" :label="`${configLabelOf(c)}（${c.key} · ${c.value.exp_to_next.length} 级）`" :value="c.key" />
            </el-select>
          </div>
          <div v-if="selectedConfig" class="qw-hint">
            当前值：{{ selectedConfig.value.exp_to_next.length }} 级经验表（源文件 {{ selectedConfig.source_path || '—' }}，v{{ selectedConfig.version }}）
          </div>
        </template>
      </div>

      <!-- 步骤 2：填写参数 -->
      <div v-else-if="step === 1" class="qw-panel">
        <template v-if="wizard === 'add_drop'">
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('original_item_id', 'original_item', '掉落物品') }}</span>
            <el-select v-model="form.itemId" filterable clearable placeholder="选择原版道具" style="width: 100%">
              <el-option v-for="it in itemOptions" :key="it.original_item_id" :label="`${it.display_name || it.name || it.item_id}（#${it.original_item_id}）`" :value="it.original_item_id" />
            </el-select>
          </div>
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('chance', 'original_drop', '几率分母') }}</span>
            <el-input-number v-model="form.chance" :min="1" :step="1" :controls="false" style="width: 220px" />
            <span class="qw-hint">chance 是分母不是百分比：1=100%，100≈1%，命中概率 ≈ 1/chance</span>
          </div>
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('amount', 'original_drop', '掉落数量') }}</span>
            <el-input-number v-model="form.amount" :min="1" :step="1" :controls="false" style="width: 220px" />
          </div>
        </template>

        <template v-else-if="wizard === 'edit_shop'">
          <el-radio-group v-model="form.shopAction" class="qw-action">
            <el-radio-button value="add">新增商品</el-radio-button>
            <el-radio-button value="remove">移除商品</el-radio-button>
            <el-radio-button value="price">价格 / 限购</el-radio-button>
          </el-radio-group>
          <div v-if="form.shopAction === 'add'" class="qw-field">
            <span class="qw-field__label">{{ displayLabel('stock_template', 'shop', '新增商品条目') }}</span>
            <el-select v-model="form.addStock" filterable clearable placeholder="选择要加入商店的道具" style="width: 100%">
              <el-option v-for="it in itemOptions" :key="it.item_id" :label="`${it.display_name || it.name || it.item_id}（${it.item_id}）`" :value="it.item_id" />
            </el-select>
          </div>
          <div v-else-if="form.shopAction === 'remove'" class="qw-field">
            <span class="qw-field__label">{{ displayLabel('stock_template', 'shop', '移除商品条目') }}</span>
            <el-select v-model="form.removeStock" filterable clearable placeholder="选择要移除的现有商品" style="width: 100%">
              <el-option v-for="id in (selectedShop && selectedShop.data.stock_template) || []" :key="id" :label="id" :value="id" />
            </el-select>
          </div>
          <div v-if="form.shopAction === 'price' || form.shopAction === 'add'" class="qw-field">
            <span class="qw-field__label">{{ displayLabel('buy_markup', 'shop', '售价倍率') }}</span>
            <el-input-number v-model="form.buyMarkup" :min="0.01" :step="0.1" :controls="false" style="width: 220px" />
            <span class="qw-hint">仅当商店源文件含 buy_markup 时生效，否则显式忽略不臆造</span>
          </div>
          <div v-if="selectedShop && Object.prototype.hasOwnProperty.call(selectedShop.data, 'daily_limit')" class="qw-field">
            <span class="qw-field__label">{{ displayLabel('daily_limit', 'shop', '每日限购数量') }}</span>
            <el-input-number v-model="form.dailyLimit" :min="0" :step="1" :controls="false" style="width: 220px" />
          </div>
          <div class="qw-hint">真实商店数据仅含 stock_template 条目列表（无单品价格/数量字段）；「数量」按商品条目数或源文件已有的 daily_limit 表达。</div>
        </template>

        <template v-else>
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('level', 'config', '等级') }}</span>
            <el-input-number v-model="form.level" :min="1" :max="selectedConfig ? selectedConfig.value.exp_to_next.length : 1" :step="1" :controls="false" style="width: 220px" />
          </div>
          <div class="qw-field">
            <span class="qw-field__label">{{ displayLabel('exp_to_next', 'config', '升级所需经验值') }}</span>
            <el-input-number v-model="form.expValue" :min="0" :step="100" :controls="false" style="width: 220px" />
            <span v-if="selectedConfig && form.level >= 1 && form.level <= selectedConfig.value.exp_to_next.length" class="qw-hint">
              当前等级 {{ form.level }} 的原值：{{ selectedConfig.value.exp_to_next[form.level - 1] }}
            </span>
          </div>
        </template>
      </div>

      <!-- 步骤 3：结构化草案预览（禁止自由写 JSON） -->
      <div v-else class="qw-panel">
        <el-alert v-if="!draft.ok" type="error" :closable="false" show-icon :title="draft.errors.join('；')" />
        <template v-else>
          <div class="qw-summary">{{ draft.draft.summary }}</div>
          <el-table :data="draft.draft.fields" size="small" border>
            <el-table-column label="字段（中文主标签 + key 副标题）" min-width="260">
              <template #default="{ row }">
                <b>{{ displayLabel(row.key, row.category, row.fallback) }}</b>
              </template>
            </el-table-column>
            <el-table-column prop="value" label="草案值" min-width="240" />
          </el-table>
          <div v-if="draft.draft.notes && draft.draft.notes.length" class="qw-warn">
            <div v-for="n in draft.draft.notes" :key="n">{{ n }}</div>
          </div>
          <div class="qw-hint" style="margin-top: 10px">
            草案目标：{{ draft.draft.kind === 'asset' ? `${draft.draft.category} / ${draft.draft.biz_key}` : `配置 ${draft.draft.key}` }}；
            保存调用 {{ toDraftRequest(draft.draft).url }}（只保存草稿，不发布）。
          </div>
        </template>
      </div>

      <div class="qw-footer">
        <el-button v-if="step > 0" @click="step--">上一步</el-button>
        <el-button v-if="step < 2" type="primary" :disabled="!canAdvance" @click="onNext">下一步</el-button>
        <template v-else>
          <el-button type="primary" :loading="busy" :disabled="!draft.ok || readOnly" @click="onSaveDraft">保存草稿并去发布</el-button>
        </template>
        <el-button @click="emit('update:modelValue', false)">关闭</el-button>
      </div>
    </div>
  </el-dialog>
</template>

<script>
// QuickWizard 纯逻辑（不依赖 Vue / DOM）：三条向导的结构化草案生成、字段元数据与草稿请求构造。
// AG-1：严格按真实资产/配置字段口径产出草案；未知项显式提示，禁止自由写 JSON。
// 纯逻辑块不引入相对模块（便于测试以 data: URL 直接 import）；UI 层传入 AC 的 fieldLabels.displayLabel。
export const WIZARD_TYPES = [
  { key: 'add_drop', name: '加掉落', description: '选怪物 → 选掉落组 → 选物品 → 填几率分母/数量 → 生成 original_drop 草案' },
  { key: 'edit_shop', name: '改商店', description: '选商店 → 选商品或调整价格/限购 → 生成 shop 草案（按源文件实际字段）' },
  { key: 'edit_exp', name: '改经验表', description: '选经验配置条目 → 选等级与经验值 → 生成 exp_table 配置草案' },
];

export const WIZARD_FIELDS = {
  add_drop: [
    { key: 'original_monster_id', category: 'original_monster', fallback: '目标怪物' },
    { key: 'drop_set', category: 'original_drop', fallback: '掉落组' },
    { key: 'original_item_id', category: 'original_item', fallback: '掉落物品' },
    { key: 'chance', category: 'original_drop', fallback: '几率分母' },
    { key: 'amount', category: 'original_drop', fallback: '掉落数量' },
    { key: 'drop_index', category: 'original_drop', fallback: '行序号' },
  ],
  edit_shop: [
    { key: 'shop_id', category: 'shop', fallback: '目标商店' },
    { key: 'stock_template', category: 'shop', fallback: '商品条目' },
    { key: 'buy_markup', category: 'shop', fallback: '售价倍率' },
    { key: 'sell_ratio', category: 'shop', fallback: '回收比例' },
    { key: 'daily_limit', category: 'shop', fallback: '每日限购数量' },
  ],
  edit_exp: [
    { key: 'exp_to_next', category: 'config', fallback: '经验配置条目' },
    { key: 'level', category: 'config', fallback: '等级' },
  ],
};

const defaultLabel = (key, _cat, fallback) => fallback || key;

export function fieldMeta(wizard, key) {
  return (WIZARD_FIELDS[wizard] || []).find((f) => f.key === key) || { key, category: '', fallback: key };
}

export function buildDropDraft(input) {
  const { group, item, chance, amount, labelOf: label = defaultLabel } = input || {};
  const errors = [];
  if (!group || !group.id) errors.push('请选择可编辑的掉落组（original_drop）');
  const data = (group && group.data) || {};
  if (!item || !Number.isFinite(Number(item.original_item_id))) errors.push('请选择掉落物品（原版道具）');
  const c = Number(chance);
  const a = Number(amount);
  if (!Number.isInteger(c) || c < 1) errors.push('几率分母 chance 必须为 ≥1 的整数（1=100%，100≈1%）');
  if (!Number.isInteger(a) || a < 1) errors.push('掉落数量 amount 必须为 ≥1 的整数');
  if (errors.length) return { ok: false, errors, draft: null };

  const existing = Array.isArray(data.drops) ? data.drops : [];
  const nextIndex = existing.reduce((m, r) => Math.max(m, Number(r && r.drop_index) || 0), 0) + 1;
  const oid = Number(item.original_item_id);
  const mid = Number(data.original_monster_id ?? String(group.biz_key || '').split('#')[0]);
  const row = {
    drop_index: nextIndex,
    original_monster_id: mid,
    item_id: 'original_' + oid,
    original_item_id: oid,
    chance: c,
    amount: a,
    drop_set: Number(data.drop_set ?? 0),
    part_only: false,
    easter_event: false,
    enabled: true,
    disabled_reason: '',
    monster_name: data.monster_name || group.name || '',
  };
  return {
    ok: true,
    errors: [],
    draft: {
      kind: 'asset',
      category: 'original_drop',
      id: group.id,
      biz_key: group.biz_key,
      publishAssetId: group.id,
      summary: `给 ${row.monster_name || mid} 的掉落组 #${row.drop_set} 新增 1 条掉落：${item.display_name || row.item_id}（chance ${c} / 数量 ${a}）`,
      patch: { drops: [...existing, row] },
      fields: [
        { key: 'original_monster_id', category: 'original_monster', fallback: '目标怪物', value: mid },
        { key: 'drop_set', category: 'original_drop', fallback: '掉落组', value: row.drop_set },
        { key: 'original_item_id', category: 'original_item', fallback: '掉落物品', value: `${row.item_id} · ${item.display_name || '未命名'}` },
        { key: 'chance', category: 'original_drop', fallback: '几率分母', value: `${c}（≈ ${(100 / c).toFixed(4)}%）` },
        { key: 'amount', category: 'original_drop', fallback: '掉落数量', value: a },
        { key: 'drop_index', category: 'original_drop', fallback: '行序号', value: nextIndex },
      ].map((f) => ({ ...f, label: label(f.key, f.category, f.fallback) })),
      notes: [],
    },
  };
}

export function buildShopDraft(input) {
  const { shop, action, selectedItem, addItem, buyMarkup, sellRatio, dailyLimit, labelOf: label = defaultLabel } = input || {};
  const errors = [];
  const notes = [];
  if (!shop || !shop.id) errors.push('请选择商店');
  const data = (shop && shop.data) || {};
  const stock = Array.isArray(data.stock_template) ? data.stock_template.slice() : [];
  if (action === 'add') {
    const id = String(addItem || '').trim();
    if (!id) errors.push('请选择要新增的商品');
    else if (stock.includes(id)) errors.push(`商品 ${id} 已在该商店中`);
    else stock.push(id);
  } else if (action === 'remove') {
    const id = String(selectedItem || '').trim();
    if (!id || !stock.includes(id)) errors.push('请选择该商店已有的商品');
    else stock.splice(stock.indexOf(id), 1);
  } else if (action !== 'price') errors.push('未知商店操作');

  const patch = {};
  if (action === 'add' || action === 'remove') patch.stock_template = stock;
  if (buyMarkup !== undefined && buyMarkup !== null && buyMarkup !== '') {
    const m = Number(buyMarkup);
    if (!Number.isFinite(m) || m <= 0) errors.push('售价倍率 buy_markup 必须 > 0');
    else if (Object.prototype.hasOwnProperty.call(data, 'buy_markup')) patch.buy_markup = m;
    else notes.push('该商店源文件没有 buy_markup 字段，已忽略售价倍率，不臆造字段');
  }
  if (sellRatio !== undefined && sellRatio !== null && sellRatio !== '') {
    const s = Number(sellRatio);
    if (!Number.isFinite(s) || s < 0 || s > 1) errors.push('回收比例 sell_ratio 需在 0~1 之间');
    else if (Object.prototype.hasOwnProperty.call(data, 'sell_ratio')) patch.sell_ratio = s;
    else notes.push('该商店源文件没有 sell_ratio 字段，已忽略回收比例，不臆造字段');
  }
  if (dailyLimit !== undefined && dailyLimit !== null && dailyLimit !== '') {
    const n = Number(dailyLimit);
    if (!Number.isInteger(n) || n < 0) errors.push('每日限购 daily_limit 必须为 ≥0 的整数');
    else if (Object.prototype.hasOwnProperty.call(data, 'daily_limit')) patch.daily_limit = n;
    else notes.push('该商店源文件没有 daily_limit 字段，已忽略每日限购，不臆造字段');
  }
  if (errors.length) return { ok: false, errors, notes, draft: null };

  const fields = [
    { key: 'stock_template', category: 'shop', fallback: '商品条目', value: `${(data.stock_template || []).length} → ${stock.length} 项${action === 'add' ? `（新增 ${addItem}）` : action === 'remove' ? `（移除 ${selectedItem}）` : ''}` },
  ];
  if (patch.buy_markup !== undefined) fields.push({ key: 'buy_markup', category: 'shop', fallback: '售价倍率', value: `${data.buy_markup} → ${patch.buy_markup}` });
  if (patch.sell_ratio !== undefined) fields.push({ key: 'sell_ratio', category: 'shop', fallback: '回收比例', value: `${data.sell_ratio} → ${patch.sell_ratio}` });
  if (patch.daily_limit !== undefined) fields.push({ key: 'daily_limit', category: 'shop', fallback: '每日限购数量', value: `${data.daily_limit} → ${patch.daily_limit}` });
  return {
    ok: true,
    errors: [],
    notes,
    draft: {
      kind: 'asset',
      category: 'shop',
      id: shop.id,
      biz_key: shop.biz_key,
      publishAssetId: shop.id,
      summary: `商店 ${shop.biz_key} 草稿：${fields.map((f) => f.value).join('；')}`,
      patch,
      fields: fields.map((f) => ({ ...f, label: label(f.key, f.category, f.fallback) })),
    },
  };
}

export function buildExpDraft(input) {
  const { config, level, expValue, labelOf: label = defaultLabel } = input || {};
  const errors = [];
  if (!config || !config.key) errors.push('请选择经验配置条目');
  const value = (config && config.value) || {};
  const arr = Array.isArray(value.exp_to_next) ? value.exp_to_next : null;
  if (!arr) errors.push('该配置没有 exp_to_next 数组，非经验表配置');
  const lv = Number(level);
  const exp = Number(expValue);
  if (!Number.isInteger(lv) || lv < 1 || (arr && lv > arr.length)) errors.push(`等级需为 1~${arr ? arr.length : 0} 的整数`);
  if (!Number.isInteger(exp) || exp < 0) errors.push('经验值需为 ≥0 的整数');
  if (errors.length) return { ok: false, errors, draft: null };

  const next = arr.slice();
  const old = next[lv - 1];
  next[lv - 1] = exp;
  return {
    ok: true,
    errors: [],
    draft: {
      kind: 'config',
      key: config.key,
      id: config.id,
      publishAssetId: 'cfg:' + config.key,
      summary: `经验表 ${config.key}：等级 ${lv} 的 exp_to_next[${lv - 1}] 由 ${old} 改为 ${exp}`,
      patch: { value: { ...value, exp_to_next: next } },
      fields: [
        { key: 'level', category: 'config', fallback: '等级', value: lv },
        { key: 'exp_to_next', category: 'config', fallback: '升级所需经验值', value: `${old} → ${exp}` },
      ].map((f) => ({ ...f, label: label(f.key, f.category, f.fallback) })),
      notes: [],
    },
  };
}

// 草案 → 既有草稿保存接口（只写草稿；不调用 /publish，不绕过 diff / 回归钩子）
export function draftRequest(draft) {
  if (!draft || !draft.kind || !draft.patch) throw new Error('无效草案');
  if (draft.kind === 'asset') return { url: '/assets/' + encodeURIComponent(draft.id), body: { data: draft.patch } };
  if (draft.kind === 'config') return { url: '/configs/' + encodeURIComponent(draft.key), body: { value: draft.patch.value, note: 'quick-wizard' } };
  throw new Error('未知草案类型：' + draft.kind);
}
</script>

<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../api.js';
import { displayLabel } from '../lib/fieldLabels.js';
import { labelOf as configLabelOf } from '../lib/configGroups.js';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  category: { type: String, default: '' },
  readOnly: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'submitted', 'goto-publish']);
const TYPES = WIZARD_TYPES;
const toDraftRequest = draftRequest;

const wizard = ref('add_drop');
const step = ref(0);
const loading = ref(false);
const busy = ref(false);
const allAssets = ref([]);
const allConfigs = ref([]);
const form = reactive({
  monsterKey: '', dropGroupId: '',
  itemId: '', chance: 10, amount: 1,
  shopId: '', shopAction: 'add', addStock: '', removeStock: '', buyMarkup: 1, dailyLimit: 0,
  configKey: '', level: 1, expValue: 0,
});

const currentWizard = computed(() => WIZARD_TYPES.find((w) => w.key === wizard.value) || WIZARD_TYPES[0]);
const monsterOptions = computed(() => allAssets.value.filter((a) => a.category === 'original_monster'));
const dropGroups = computed(() => {
  if (!form.monsterKey) return [];
  return allAssets.value.filter((a) => a.category === 'original_drop' && String(a.biz_key || '').startsWith(form.monsterKey + '#'));
});
const shopOptions = computed(() => allAssets.value.filter((a) => a.category === 'shop'));
const itemOptions = computed(() => allAssets.value.filter((a) => a.category === 'original_item' || a.category === 'item'));
const expConfigOptions = computed(() => allConfigs.value.filter((c) => c && c.value && Array.isArray(c.value.exp_to_next)));
const selectedMonster = computed(() => monsterOptions.value.find((m) => m.biz_key === form.monsterKey) || null);
const selectedShop = computed(() => shopOptions.value.find((s) => s.id === form.shopId) || null);
const selectedConfig = computed(() => expConfigOptions.value.find((c) => c.key === form.configKey) || null);

const canAdvance = computed(() => {
  if (step.value === 0) {
    if (wizard.value === 'add_drop') return !!(form.monsterKey && form.dropGroupId);
    if (wizard.value === 'edit_shop') return !!form.shopId;
    return !!form.configKey;
  }
  if (step.value === 1) {
    if (wizard.value === 'add_drop') return !!form.itemId && Number(form.chance) >= 1 && Number(form.amount) >= 1;
    if (wizard.value === 'edit_shop') {
      if (form.shopAction === 'add') return !!form.addStock;
      if (form.shopAction === 'remove') return !!form.removeStock;
      return Number(form.buyMarkup) > 0;
    }
    return Number(form.level) >= 1 && Number(form.expValue) >= 0;
  }
  return true;
});

const draft = computed(() => {
  const label = (k, cat, fb) => displayLabel(k, cat, fb);
  if (!canAdvance.value) return { ok: false, errors: ['请先完成上一步必填项'], draft: null };
  if (wizard.value === 'add_drop') {
    const group = allAssets.value.find((a) => a.id === form.dropGroupId);
    const item = itemOptions.value.find((it) => Number(it.original_item_id) === Number(form.itemId));
    return buildDropDraft({ group, item, chance: form.chance, amount: form.amount, labelOf: label });
  }
  if (wizard.value === 'edit_shop') {
    return buildShopDraft({
      shop: selectedShop.value, action: form.shopAction, selectedItem: form.removeStock,
      addItem: form.addStock, buyMarkup: form.shopAction === 'price' ? form.buyMarkup : undefined,
      dailyLimit: form.dailyLimit, labelOf: label,
    });
  }
  return buildExpDraft({ config: selectedConfig.value, level: form.level, expValue: form.expValue, labelOf: label });
});

function onNext() {
  if (step.value === 1) {
    if (wizard.value === 'edit_exp' && selectedConfig.value) {
      form.level = Math.min(Math.max(Number(form.level) || 1, 1), selectedConfig.value.value.exp_to_next.length);
      form.expValue = selectedConfig.value.value.exp_to_next[form.level - 1];
    }
    if (wizard.value === 'edit_shop' && selectedShop.value) {
      form.buyMarkup = Number(selectedShop.value.data.buy_markup) || 1;
      form.dailyLimit = Number(selectedShop.value.data.daily_limit) || 0;
    }
  }
  step.value++;
}

async function load() {
  loading.value = true;
  try {
    const [a, c] = await Promise.all([
      api('/assets?limit=500').catch(() => ({ items: [] })),
      api('/configs?limit=500').catch(() => ({ items: [] })),
    ]);
    allAssets.value = a.items || [];
    allConfigs.value = c.items || [];
  } finally { loading.value = false; }
}

async function onSaveDraft() {
  if (!draft.value.ok || props.readOnly) return;
  const req = draftRequest(draft.value.draft);
  busy.value = true;
  try {
    await api(req.url, { method: 'PUT', body: req.body });
    const saved = draft.value.draft;
    ElMessage.success('已保存草稿（未发布），请到「系统 → 发布回写」确认 diff 并二次确认发布');
    emit('submitted', { kind: saved.kind, id: saved.id, key: saved.key, publishAssetId: saved.publishAssetId, summary: saved.summary });
    emit('goto-publish', saved.publishAssetId);
    emit('update:modelValue', false);
  } catch (e) { ElMessage.error(e.message); } finally { busy.value = false; }
}

watch(() => props.modelValue, (v) => {
  if (!v) return;
  step.value = 0;
  wizard.value = 'add_drop';
  Object.assign(form, {
    monsterKey: '', dropGroupId: '', itemId: '', chance: 10, amount: 1,
    shopId: '', shopAction: 'add', addStock: '', removeStock: '', buyMarkup: 1, dailyLimit: 0,
    configKey: '', level: 1, expValue: 0,
  });
  load();
});
</script>

<style scoped>
.qw { min-height: 280px; }
.qw-types { margin-bottom: 8px; }
.qw-desc { color: var(--text-secondary); font-size: 12px; margin-bottom: 10px; }
.qw-steps { margin-bottom: 14px; }
.qw-panel { min-height: 220px; padding: 4px 0 10px; }
.qw-field { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.qw-field__label { min-width: 190px; font-size: 13px; font-weight: 500; }
.qw-action { margin-bottom: 10px; }
.qw-hint { color: var(--text-secondary); font-size: 12px; }
.qw-warn { color: #e6a23c; font-size: 12px; margin-top: 8px; }
.qw-summary { font-weight: 600; margin-bottom: 10px; }
.qw-footer { display: flex; gap: 8px; justify-content: flex-end; border-top: 1px solid var(--border); padding-top: 10px; }
</style>
