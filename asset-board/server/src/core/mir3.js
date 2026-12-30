// mir3.js — 传奇3（Mir3）语义字段映射层（模块 A）
// 源 JSON 的 key 保持不变（不直接改源 key），这里只定义「传奇3 字段名 → 源 key」的语义映射，
// 用于专用编辑器（分组 / 中文标签 / 成对上下限 / 只读 / 枚举引用 / 筛选）。
import fs from 'node:fs';
import path from 'node:path';

// 每个分类：groups[].fields[] = { key(源 key), mir3(传奇3 字段名), label(中文名), group, readonly?, pair?, min?, max?, hint? }
export const EDITORS = {
  item: {
    title: '物品 / 装备属性',
    preview: 'icon',
    nameField: 'display_name',
    quick: ['基础', '需求', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'item_id', mir3: 'Idx', label: '物品编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'weight', mir3: 'Weight', label: '重量', min: 0, max: 65535 },
        { key: 'max_durability', mir3: 'DuraMax', label: '最大耐久', min: 0, max: 2147483647 },
        { key: 'max_stack', mir3: 'MaxStack', label: '堆叠上限', min: 1, max: 99999 },
        { key: 'price', mir3: 'Price', label: '价格', min: 0, max: 2147483647 },
        { key: 'description', mir3: 'Desc', label: '描述' },
      ] },
      { name: '需求', fields: [
        { key: 'required_class', mir3: 'Need', label: '需要职业' },
        { key: 'required_amount', mir3: 'NeedLevel', label: '需要等级 / 数量', min: 0, max: 99999, hint: 'required_type=Level 时为需要等级' },
        { key: 'required_gender', mir3: 'NeedGender', label: '需要性别' },
        { key: 'required_type', mir3: 'NeedType', label: '需要类型' },
      ] },
      { name: '战斗', fields: [
        { key: 'min_dc', mir3: 'DC', label: '攻击下限', pair: 'max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_dc', mir3: 'DC2', label: '攻击上限', pair: 'min_dc', min: 0, max: 2147483647 },
        { key: 'min_mc', mir3: 'MC', label: '魔法下限', pair: 'max_mc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_mc', mir3: 'MC2', label: '魔法上限', pair: 'min_mc', min: 0, max: 2147483647 },
        { key: 'min_sc', mir3: 'SC', label: '道术下限', pair: 'max_sc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_sc', mir3: 'SC2', label: '道术上限', pair: 'min_sc', min: 0, max: 2147483647 },
        { key: 'ac_min', mir3: 'AC', label: '防御下限', pair: 'ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'ac_max', mir3: 'AC2', label: '防御上限', pair: 'ac_min', min: 0, max: 2147483647 },
        { key: 'mac_min', mir3: 'MAC', label: '魔防下限', pair: 'mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'mac_min', min: 0, max: 2147483647 },
        { key: 'max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'max_mp', mir3: 'MP', label: '魔法上限', min: 0, max: 2147483647 },
        { key: 'accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
        { key: 'poison_evade', mir3: 'PoisonEvade', label: '毒物躲避', min: 0, max: 100 },
        { key: 'heal_amount', mir3: 'HealAmount', label: '回复生命', min: 0, max: 2147483647 },
        { key: 'heal_mp', mir3: 'HealMP', label: '回复魔法', min: 0, max: 2147483647 },
        { key: 'mp_cost', mir3: 'MpCost', label: '魔法消耗', min: 0, max: 65535 },
      ] },
      { name: '类型与外观', fields: [
        { key: 'item_type', mir3: 'StdMode', label: '物品类型', enumRef: 'item.item_type', filter: true },
        { key: 'equip_slot', mir3: 'EquipSlot', label: '装备槽' },
        { key: 'weapon_shape', mir3: 'Shape', label: '外观代码（武器）', min: 0, max: 65535, hint: '仅武器使用' },
        { key: 'armor_shape', mir3: 'Shape', label: '外观代码（衣服）', min: 0, max: 65535, hint: '仅衣服使用' },
        { key: 'helmet_shape', mir3: 'Shape', label: '外观代码（头盔）', min: 0, max: 65535, hint: '仅头盔使用' },
        { key: 'poison_shape', mir3: 'Shape', label: '外观代码（毒药）', min: 0, max: 65535 },
        { key: 'rarity', mir3: 'Quality', label: '品质', min: 0, max: 10, filter: true },
      ] },
      { name: '特殊', fields: [
        { key: 'can_sell', mir3: 'CanSell', label: '可出售' },
        { key: 'stackable', mir3: 'Stackable', label: '可堆叠' },
        { key: 'use_effect', mir3: 'UseEffect', label: '使用效果' },
        { key: 'learns_skill', mir3: 'LearnsSkill', label: '学习技能' },
        { key: 'char_class', mir3: 'CharClass', label: '限定职业' },
        { key: 'damage_power_multiplier', mir3: 'DmgMul', label: '伤害倍率', min: 0, max: 100 },
        { key: 'treasure_spot_pool', mir3: 'TreasurePool', label: '挖宝池' },
        { key: 'card_id', mir3: 'CardId', label: '关联卡牌' },
        { key: 'card_quality', mir3: 'CardQuality', label: '卡牌品质' },
        { key: 'retired', mir3: 'Retired', label: '已停用' },
        { key: 'original_item_id', mir3: 'OrigIdx', label: '原版编号', readonly: true },
      ] },
    ],
    // 传奇3 有、但当前源数据里没有的字段（编辑器里显式标出，不伪造可编辑项）
    unmapped: [
      { mir3: 'SuitIdx', label: '套装编号', group: '特殊', reason: '源数据无此字段' },
      { mir3: 'Anicount', label: '动画计数', group: '特殊', reason: '源数据无此字段' },
      { mir3: 'Looks', label: '外观编号', group: '类型与外观', reason: '源数据以 weapon_shape / armor_shape / helmet_shape 表达' },
    ],
    filters: [
      { key: 'item_type', label: 'StdMode 类型', kind: 'enum' },
      { key: 'rarity', label: '品质 Quality', kind: 'range' },
      { key: 'required_amount', label: 'NeedLevel 区间', kind: 'range' },
      { key: 'price', label: '价格区间', kind: 'range' },
    ],
  },

  original_item: {
    title: '原版装备属性',
    preview: null,
    nameField: 'display_name',
    quick: ['基础', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'original_item_id', mir3: 'OrigIdx', label: '原版编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'item_id', mir3: 'LiveIdx', label: '活道具编号', readonly: true },
        { key: 'item_type', mir3: 'StdMode', label: '物品类型', filter: true },
        { key: 'original_item_type', mir3: 'StdModeOrig', label: '原版类型' },
        { key: 'weight', mir3: 'Weight', label: '重量', min: 0, max: 65535 },
        { key: 'price', mir3: 'Price', label: '价格', min: 0, max: 2147483647 },
        { key: 'sell_rate', mir3: 'SellRate', label: '出售率', min: 0, max: 100 },
        { key: 'max_stack', mir3: 'MaxStack', label: '堆叠上限', min: 1, max: 9999999 },
        { key: 'stackable', mir3: 'Stackable', label: '可堆叠' },
        { key: 'max_durability', mir3: 'DuraMax', label: '最大耐久', min: 0, max: 2147483647 },
        { key: 'rarity', mir3: 'Quality', label: '品质', min: 0, max: 10, filter: true },
        { key: 'required_class', mir3: 'Need', label: '需要职业' },
        { key: 'required_gender', mir3: 'NeedGender', label: '需要性别' },
        { key: 'required_type', mir3: 'NeedType', label: '需要类型' },
        { key: 'required_amount', mir3: 'NeedLevel', label: '需要等级 / 数量', min: 0, max: 99999 },
        { key: 'equip_slot', mir3: 'EquipSlot', label: '装备槽' },
        { key: 'shape', mir3: 'Shape', label: '外观代码', min: 0, max: 65535 },
        { key: 'image', mir3: 'Image', label: '图片编号', min: 0, max: 2147483647 },
        { key: 'description', mir3: 'Desc', label: '描述' },
        { key: 'set_id', mir3: 'SuitIdx', label: '套装编号', min: 0, max: 2147483647 },
      ] },
      { name: '战斗', fields: [
        { key: 'stats.min_dc', mir3: 'DC', label: '攻击下限', pair: 'stats.max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_dc', mir3: 'DC2', label: '攻击上限', pair: 'stats.min_dc', min: 0, max: 2147483647 },
        { key: 'stats.min_mc', mir3: 'MC', label: '魔法下限', pair: 'stats.max_mc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_mc', mir3: 'MC2', label: '魔法上限', pair: 'stats.min_mc', min: 0, max: 2147483647 },
        { key: 'stats.min_sc', mir3: 'SC', label: '道术下限', pair: 'stats.max_sc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_sc', mir3: 'SC2', label: '道术上限', pair: 'stats.min_sc', min: 0, max: 2147483647 },
        { key: 'stats.ac_min', mir3: 'AC', label: '防御下限', pair: 'stats.ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.ac_max', mir3: 'AC2', label: '防御上限', pair: 'stats.ac_min', min: 0, max: 2147483647 },
        { key: 'stats.mac_min', mir3: 'MAC', label: '魔防下限', pair: 'stats.mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'stats.mac_min', min: 0, max: 2147483647 },
        { key: 'stats.max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'stats.accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'stats.agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'stats.luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'item_type', label: 'StdMode 类型', kind: 'enum' },
      { key: 'rarity', label: '品质 Quality', kind: 'range' },
      { key: 'price', label: '价格区间', kind: 'range' },
    ],
  },

  original_monster: {
    title: '原版怪物属性',
    preview: null,
    nameField: 'display_name',
    quick: ['基础', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'original_monster_id', mir3: 'OrigIdx', label: '原版编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'name', mir3: 'NameOrig', label: '原版名' },
        { key: 'level', mir3: 'Lvl', label: '等级', min: 0, max: 999 },
        { key: 'experience', mir3: 'Exp', label: '经验', min: 0, max: 2147483647, filter: true },
        { key: 'view_range', mir3: 'ViewRange', label: '视野', min: 0, max: 100 },
        { key: 'cool_eye', mir3: 'CoolEye', label: '痴身', min: 0, max: 100 },
        { key: 'attack_delay', mir3: 'AttackSPD', label: '攻击间隔(ms)', min: 0, max: 2147483647 },
        { key: 'move_delay', mir3: 'MoveSPD', label: '移动间隔(ms)', min: 0, max: 2147483647 },
        { key: 'is_boss', mir3: 'Boss', label: 'BOSS' },
        { key: 'undead', mir3: 'Undead', label: '亡灵' },
        { key: 'can_push', mir3: 'CanPush', label: '可推' },
        { key: 'can_tame', mir3: 'CanTame', label: '可驯' },
        { key: 'defense', mir3: 'Defense', label: '防御', min: 0, max: 2147483647 },
        { key: 'mr', mir3: 'MR', label: '魔御', min: 0, max: 2147483647 },
        { key: 'flag', mir3: 'Flag', label: '标记' },
      ] },
      { name: '战斗', fields: [
        { key: 'stats.max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'stats.min_dc', mir3: 'DC', label: '攻击下限', pair: 'stats.max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_dc', mir3: 'DC2', label: '攻击上限', pair: 'stats.min_dc', min: 0, max: 2147483647 },
        { key: 'stats.min_mc', mir3: 'MC', label: '魔法下限', pair: 'stats.max_mc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_mc', mir3: 'MC2', label: '魔法上限', pair: 'stats.min_mc', min: 0, max: 2147483647 },
        { key: 'stats.min_sc', mir3: 'SC', label: '道术下限', pair: 'stats.max_sc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_sc', mir3: 'SC2', label: '道术上限', pair: 'stats.min_sc', min: 0, max: 2147483647 },
        { key: 'stats.ac_min', mir3: 'AC', label: '防御下限', pair: 'stats.ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.ac_max', mir3: 'AC2', label: '防御上限', pair: 'stats.ac_min', min: 0, max: 2147483647 },
        { key: 'stats.mac_min', mir3: 'MAC', label: '魔防下限', pair: 'stats.mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'stats.mac_min', min: 0, max: 2147483647 },
        { key: 'stats.accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'stats.agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'stats.luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'experience', label: 'Exp 区间', kind: 'range' },
      { key: 'level', label: '等级区间', kind: 'range' },
    ],
  },

  original_monster: {
    title: '原版怪物属性',
    preview: null,
    nameField: 'display_name',
    quick: ['基础', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'original_monster_id', mir3: 'OrigIdx', label: '原版编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'name', mir3: 'NameOrig', label: '原版名' },
        { key: 'level', mir3: 'Lvl', label: '等级', min: 0, max: 999 },
        { key: 'experience', mir3: 'Exp', label: '经验', min: 0, max: 2147483647, filter: true },
        { key: 'view_range', mir3: 'ViewRange', label: '视野', min: 0, max: 100 },
        { key: 'cool_eye', mir3: 'CoolEye', label: '痴身', min: 0, max: 100 },
        { key: 'attack_delay', mir3: 'AttackSPD', label: '攻击间隔(ms)', min: 0, max: 2147483647 },
        { key: 'move_delay', mir3: 'MoveSPD', label: '移动间隔(ms)', min: 0, max: 2147483647 },
        { key: 'is_boss', mir3: 'Boss', label: 'BOSS' },
        { key: 'undead', mir3: 'Undead', label: '亡灵' },
        { key: 'can_push', mir3: 'CanPush', label: '可推' },
        { key: 'can_tame', mir3: 'CanTame', label: '可驯' },
        { key: 'defense', mir3: 'Defense', label: '防御', min: 0, max: 2147483647 },
        { key: 'mr', mir3: 'MR', label: '魔御', min: 0, max: 2147483647 },
        { key: 'flag', mir3: 'Flag', label: '标记' },
      ] },
      { name: '战斗', fields: [
        { key: 'stats.max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'stats.min_dc', mir3: 'DC', label: '攻击下限', pair: 'stats.max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_dc', mir3: 'DC2', label: '攻击上限', pair: 'stats.min_dc', min: 0, max: 2147483647 },
        { key: 'stats.min_mc', mir3: 'MC', label: '魔法下限', pair: 'stats.max_mc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_mc', mir3: 'MC2', label: '魔法上限', pair: 'stats.min_mc', min: 0, max: 2147483647 },
        { key: 'stats.min_sc', mir3: 'SC', label: '道术下限', pair: 'stats.max_sc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.max_sc', mir3: 'SC2', label: '道术上限', pair: 'stats.min_sc', min: 0, max: 2147483647 },
        { key: 'stats.ac_min', mir3: 'AC', label: '防御下限', pair: 'stats.ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.ac_max', mir3: 'AC2', label: '防御上限', pair: 'stats.ac_min', min: 0, max: 2147483647 },
        { key: 'stats.mac_min', mir3: 'MAC', label: '魔防下限', pair: 'stats.mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'stats.mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'stats.mac_min', min: 0, max: 2147483647 },
        { key: 'stats.accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'stats.agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'stats.luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'experience', label: 'Exp 区间', kind: 'range' },
      { key: 'level', label: '等级区间', kind: 'range' },
    ],
  },

  monster: {
    title: '怪物属性',
    preview: 'sprite',
    nameField: 'display_name',
    quick: ['基础', '战斗'],
    groups: [
      { name: '基础', fields: [
        { key: 'monster_id', mir3: 'Idx', label: '怪物编号', readonly: true },
        { key: 'display_name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'element', mir3: 'Race', label: '种族 / 元素', filter: true },
        { key: 'is_elite', mir3: 'Elite', label: '精英怪', filter: true },
        { key: 'card_pool', mir3: 'CardPool', label: '卡池' },
        { key: 'drop_table_id', mir3: 'DropTable', label: '掉落表' },
      ] },
      { name: '战斗', fields: [
        { key: 'max_health', mir3: 'HP', label: '生命上限', min: 0, max: 2147483647 },
        { key: 'exp_reward', mir3: 'Exp', label: '经验', min: 0, max: 2147483647 },
        { key: 'min_dc', mir3: 'DC', label: '攻击下限', pair: 'max_dc', pairLead: true, min: 0, max: 2147483647 },
        { key: 'max_dc', mir3: 'DC2', label: '攻击上限', pair: 'min_dc', min: 0, max: 2147483647 },
        { key: 'ac_min', mir3: 'AC', label: '防御下限', pair: 'ac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'ac_max', mir3: 'AC2', label: '防御上限', pair: 'ac_min', min: 0, max: 2147483647 },
        { key: 'mac_min', mir3: 'MAC', label: '魔防下限', pair: 'mac_max', pairLead: true, min: 0, max: 2147483647 },
        { key: 'mac_max', mir3: 'MAC2', label: '魔防上限', pair: 'mac_min', min: 0, max: 2147483647 },
        { key: 'attack', mir3: 'Attack', label: '基础攻击', min: 0, max: 2147483647 },
        { key: 'defense', mir3: 'Defense', label: '基础防御', min: 0, max: 2147483647 },
        { key: 'mr', mir3: 'MR', label: '魔御', min: 0, max: 2147483647 },
        { key: 'accuracy', mir3: 'Accuracy', label: '准确', min: 0, max: 65535 },
        { key: 'agility', mir3: 'Agility', label: '敏捷', min: 0, max: 65535 },
        { key: 'luck', mir3: 'Luck', label: '幸运', min: -10, max: 10 },
        { key: 'move_speed', mir3: 'MoveSpeed', label: '移动速度', min: 0, max: 1000 },
        { key: 'hp_regen', mir3: 'HpRegen', label: '生命回复', min: 0, max: 100000 },
        { key: 'mp_regen', mir3: 'MpRegen', label: '魔法回复', min: 0, max: 100000 },
        { key: 'poise_resist', mir3: 'PoiseResist', label: '韧性', min: 0, max: 1 },
        { key: 'float_resist', mir3: 'FloatResist', label: '硬直抵抗', min: 0, max: 1 },
      ] },
    ],
    unmapped: [
      { mir3: 'Lvl', label: '等级', group: '基础', reason: '源数据无此字段（等级由刷怪区 level_min / level_max 决定）' },
      { mir3: 'Appr', label: '外观', group: '外观', reason: '外观由序列帧目录 assets/enemy/<kind>/ 决定，非怪物属性字段' },
      { mir3: 'Attack_SPD', label: '攻击速度', group: '战斗', reason: '源数据无此字段' },
    ],
    filters: [
      { key: 'element', label: 'Race 种族', kind: 'enum' },
      { key: 'is_elite', label: '精英怪', kind: 'bool' },
      { key: 'exp_reward', label: 'Exp 区间', kind: 'range' },
      { key: 'max_health', label: 'HP 区间', kind: 'range' },
    ],
  },
  map: {
    title: '地图属性',
    preview: null,
    nameField: 'title_text',
    quick: ['基础'],
    groups: [
      { name: '基础', fields: [
        { key: 'map_id', mir3: 'MapId', label: '地图编号', readonly: true },
        { key: 'title_text', mir3: 'Name', label: '地图名', required: true, unique: true },
        { key: 'grid_w', mir3: 'Width', label: '宽（格）', min: 0, max: 5000 },
        { key: 'grid_h', mir3: 'Height', label: '高（格）', min: 0, max: 5000 },
        { key: 'map_pack_id', mir3: 'MapPack', label: '瓦片包', readonly: true },
        { key: 'level_req', mir3: 'LevelReq', label: '等级要求', min: 0, max: 999 },
        { key: 'is_safe_zone', mir3: 'SafeZone', label: '安全区' },
      ] },
      { name: '刷怪与连接', fields: [
        { key: 'spawn_key', mir3: 'SpawnKey', label: '刷怪键' },
        { key: 'player_spawn_grid', mir3: 'PlayerSpawn', label: '玩家出生点' },
        { key: 'entry_spawns', mir3: 'EntrySpawns', label: '入口点' },
        { key: 'external_links', mir3: 'ExternalLinks', label: '出入口连接' },
        { key: 'spawn_regions', mir3: 'SpawnRegions', label: '刷怪区' },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'is_safe_zone', label: '安全区', kind: 'bool' },
      { key: 'level_req', label: '等级要求区间', kind: 'range' },
    ],
  },

  quest: {
    title: '任务属性',
    preview: null,
    nameField: 'title_key',
    quick: ['基础', '目标与奖励'],
    groups: [
      { name: '基础', fields: [
        { key: 'quest_id', mir3: 'QuestId', label: '任务编号', readonly: true },
        { key: 'title_key', mir3: 'Title', label: '标题', required: true, unique: true },
        { key: 'quest_type', mir3: 'Type', label: '任务类型' },
        { key: 'chapter', mir3: 'Chapter', label: '章节', min: 0, max: 999 },
        { key: 'min_level', mir3: 'MinLevel', label: '最低等级', min: 0, max: 999 },
        { key: 'max_level', mir3: 'MaxLevel', label: '最高等级', min: 0, max: 999 },
        { key: 'giver_npc', mir3: 'Giver', label: '发布 NPC' },
        { key: 'turn_in_npc', mir3: 'TurnIn', label: '交付 NPC' },
        { key: 'repeatable', mir3: 'Repeatable', label: '可重复' },
        { key: 'retired', mir3: 'Retired', label: '已停用' },
      ] },
      { name: '目标与奖励', fields: [
        { key: 'objectives', mir3: 'Objectives', label: '任务目标', widget: 'objectives' },
        { key: 'rewards', mir3: 'Rewards', label: '奖励', widget: 'rewards' },
      ] },
      { name: '前置与条件', fields: [
        { key: 'prerequisites', mir3: 'Prerequisites', label: '前置任务', widget: 'prereq' },
        { key: 'required_class', mir3: 'NeedClass', label: '限定职业' },
        { key: 'daily_reset', mir3: 'DailyReset', label: '每日重置' },
        { key: 'daily_slot', mir3: 'DailySlot', label: '每日槽位', min: 0, max: 99 },
        { key: 'expire_after_sec', mir3: 'ExpireSec', label: '超时秒数', min: 0, max: 2147483647 },
        { key: 'trigger', mir3: 'Trigger', label: '触发条件' },
        { key: 'fail_conditions', mir3: 'FailConditions', label: '失败条件' },
      ] },
      { name: '文本', fields: [
        { key: 'accept_text', mir3: 'AcceptText', label: '接取文本', multiline: true },
        { key: 'progress_text', mir3: 'ProgressText', label: '进行中文本', multiline: true },
        { key: 'completed_text', mir3: 'CompletedText', label: '完成文本', multiline: true },
        { key: 'desc_key', mir3: 'Desc', label: '描述' },
        { key: 'tracking_text_key', mir3: 'Tracking', label: '追踪文本' },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'quest_type', label: '任务类型', kind: 'enum' },
      { key: 'chapter', label: '章节', kind: 'range' },
      { key: 'min_level', label: '最低等级区间', kind: 'range' },
    ],
  },

  card: {
    title: '卡牌属性',
    preview: null,
    nameField: 'name',
    quick: ['基础', '效果'],
    groups: [
      { name: '基础', fields: [
        { key: 'card_id', mir3: 'CardId', label: '卡牌编号', readonly: true },
        { key: 'name', mir3: 'Name', label: '名称', required: true, unique: true },
        { key: 'quality', mir3: 'Quality', label: '品质' },
        { key: 'card_kind', mir3: 'Kind', label: '卡牌类型' },
        { key: 'effect_kind', mir3: 'EffectKind', label: '效果类型' },
        { key: 'cost', mir3: 'Cost', label: '费用', min: 0, max: 99 },
        { key: 'stack_max', mir3: 'StackMax', label: '堆叠上限', min: 1, max: 9999 },
        { key: 'required_level', mir3: 'NeedLevel', label: '需要等级', min: 0, max: 999 },
        { key: 'item_id', mir3: 'ItemId', label: '关联物品编号' },
      ] },
      { name: '效果', fields: [
        { key: 'effects', mir3: 'Effects', label: '效果列表', widget: 'effects' },
        { key: 'duration_sec', mir3: 'Duration', label: '持续秒数', min: 0, max: 86400 },
        { key: 'max_active_group', mir3: 'MaxActiveGroup', label: '互斥组' },
        { key: 'level_scale', mir3: 'LevelScale', label: '等级缩放' },
      ] },
      { name: '限制与来源', fields: [
        { key: 'class_allow', mir3: 'ClassAllow', label: '可用职业' },
        { key: 'usable_maps', mir3: 'UsableMaps', label: '可用地图' },
        { key: 'skill_id', mir3: 'SkillId', label: '关联技能' },
        { key: 'special', mir3: 'Special', label: '特殊卡' },
        { key: 'source', mir3: 'Source', label: '来源' },
        { key: 'icon', mir3: 'Icon', label: '图标' },
        { key: 'desc', mir3: 'Desc', label: '描述', multiline: true },
      ] },
    ],
    unmapped: [],
    filters: [
      { key: 'quality', label: '品质', kind: 'enum' },
      { key: 'card_kind', label: '卡牌类型', kind: 'enum' },
      { key: 'effect_kind', label: '效果类型', kind: 'enum' },
    ],
  },
};


// 编辑器模型：映射 + schema（类型 / 枚举 options 从真实数据 distinct 来）
function schemaOf(cat) {
  try { return JSON.parse(cat.schema_json || '[]'); } catch { return []; }
}

// 通用编辑器模型：没有专用映射的分类，按 schema 自带的 label / group 分组（只读字段单独归组）
export function getGenericEditorModel(db, category) {
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(category);
  if (!cat) return null;
  const schema = schemaOf(cat);
  const order = [];
  const groups = new Map();
  for (const f of schema) {
    const g = f.group || '基础';
    if (!groups.has(g)) { groups.set(g, []); order.push(g); }
    groups.get(g).push({
      key: f.key,
      mir3: '',
      label: f.label || f.key,
      type: f.type,
      options: f.options || undefined,
      schema_label: f.label,
      required: !!f.required,
      readonly: f.key === cat.key_field,
      group: g,
      widget: f.widget || undefined,
    });
  }
  const nameField = schema.some((f) => f.key === 'name') ? 'name' : (schema.some((f) => f.key === 'display_name') ? 'display_name' : cat.key_field);
  const quick = order.filter((g) => g === '基础').slice(0, 1);
  return {
    category,
    title: cat.name,
    editor: cat.editor || 'generic',
    preview: null,
    mapped: false,
    groups: order.map((g) => ({ name: g, fields: groups.get(g) })),
    unmapped: [],
    filters: schema.filter((f) => f.type === 'enum' && f.options && f.options.length && f.key !== cat.key_field)
      .slice(0, 3).map((f) => ({ key: f.key, label: f.label || f.key, kind: 'enum', options: f.options })),
    key_field: cat.key_field,
    name_field: nameField,
    quick,
  };
}

export function getEditorModel(db, category) {
  const def = EDITORS[category];
  const cat = db.prepare('SELECT * FROM category_def WHERE key = ?').get(category);
  if (!cat) return null;
  if (!def) return getGenericEditorModel(db, category);
  const schema = schemaOf(cat);
  const byKey = new Map(schema.map((f) => [f.key, f]));

  const mapped = new Set();
  const groups = def.groups.map((g) => ({
    name: g.name,
    fields: g.fields.filter((f) => byKey.has(f.key)).map((f) => {
      mapped.add(f.key);
      const s = byKey.get(f.key);
      return { ...f, type: s.type, options: s.options || undefined, schema_label: s.label };
    }),
  })).filter((g) => g.fields.length);

  // 映射没覆盖到的 schema 字段：放进「其他」，不丢字段
  const rest = schema.filter((f) => !mapped.has(f.key)).map((f) => ({ key: f.key, mir3: '', label: f.label || f.key, type: f.type, options: f.options, group: '其他' }));
  if (rest.length) groups.push({ name: '其他', fields: rest });

  return {
    category,
    title: def.title,
    editor: cat.editor,
    preview: def.preview,
    mapped: true,
    groups,
    unmapped: def.unmapped || [],
    filters: (def.filters || []).map((f) => {
      const s = byKey.get(f.key);
      return { ...f, options: s && s.options ? s.options : undefined };
    }),
    key_field: cat.key_field,
    name_field: def.nameField || 'name',
    quick: def.quick || [],
  };
}

// 字段中文标签（发布 diff 用）
export function labelOf(category, key) {
  const def = EDITORS[category];
  if (def) {
    for (const g of def.groups) for (const f of g.fields) if (f.key === key) return f.label;
  }
  return key;
}

// 预览：道具图标 / 怪物序列帧首帧
export function resolvePreview(projectPath, category, data) {
  if (category === 'item') {
    const id = data && data.item_id;
    if (!id) return null;
    const rel = `assets/ui/icons/item/${id}.png`;
    return fs.existsSync(path.join(projectPath, rel)) ? { kind: 'icon', path: rel } : null;
  }
  if (category === 'monster') {
    const id = String((data && data.monster_id) || '');
    const guess = id.replace(/^mob_/, '').replace(/_\d+$/, '');
    for (const name of [guess, id]) {
      const rel = `assets/enemy/${name}/strips/idle/idle_d00.png`;
      if (name && fs.existsSync(path.join(projectPath, rel))) return { kind: 'sprite', path: rel, dir: `assets/enemy/${name}` };
    }
    return null;
  }
  if (category === 'map') {
    // 地图没有拼好的整图：用瓦片图集首图做缩略图（前端另画热点示意）
    const pack = String((data && data.map_pack_id) || '');
    if (!pack) return null;
    const rel = `assets/maps/${pack}/atlases/00_000.png`;
    return fs.existsSync(path.join(projectPath, rel)) ? { kind: 'map_atlas', path: rel, dir: `assets/maps/${pack}` } : null;
  }
  return null;
}

// 列表卡片上的关键数值
export function statsOf(category, data) {
  if (category === 'monster') {
    return [
      { label: 'HP', value: data.max_health },
      { label: 'Exp', value: data.exp_reward },
      { label: 'DC', value: `${data.min_dc ?? 0}–${data.max_dc ?? 0}` },
    ].filter((x) => x.value !== undefined);
  }
  if (category === 'item') {
    const out = [];
    if (data.min_dc !== undefined || data.max_dc !== undefined) out.push({ label: 'DC', value: `${data.min_dc ?? 0}–${data.max_dc ?? 0}` });
    if (data.ac_min !== undefined || data.ac_max !== undefined) out.push({ label: 'AC', value: `${data.ac_min ?? 0}–${data.ac_max ?? 0}` });
    if (data.price !== undefined) out.push({ label: '价', value: data.price });
    return out;
  }
  if (category === 'original_item') {
    // 台账里 stats.* 是平铺字段
    const out = [];
    if (data['stats.min_dc'] !== undefined || data['stats.max_dc'] !== undefined) out.push({ label: 'DC', value: `${data['stats.min_dc'] ?? 0}–${data['stats.max_dc'] ?? 0}` });
    if (data['stats.ac_min'] !== undefined || data['stats.ac_max'] !== undefined) out.push({ label: 'AC', value: `${data['stats.ac_min'] ?? 0}–${data['stats.ac_max'] ?? 0}` });
    if (data.price !== undefined) out.push({ label: '价', value: data.price });
    return out;
  }
  if (category === 'original_monster') {
    // 台账里 stats.* 是平铺字段
    const out = [];
    if (data['stats.max_health'] !== undefined) out.push({ label: 'HP', value: data['stats.max_health'] });
    if (data.experience !== undefined) out.push({ label: 'Exp', value: data.experience });
    if (data['stats.min_dc'] !== undefined || data['stats.max_dc'] !== undefined) out.push({ label: 'DC', value: `${data['stats.min_dc'] ?? 0}–${data['stats.max_dc'] ?? 0}` });
    return out;
  }
  if (category === 'map') {
    const regions = Array.isArray(data.spawn_regions) ? data.spawn_regions : [];
    const kinds = new Set();
    let total = 0;
    for (const r of regions) for (const p of r.pool || []) { kinds.add(p.kind); total += Number(p.count || 0); }
    return [
      { label: '刷怪区', value: regions.length },
      { label: '怪种', value: kinds.size },
      { label: '怪物数', value: total },
      { label: '等级要求', value: data.level_req },
    ].filter((x) => x.value !== undefined);
  }
  return [];
}
