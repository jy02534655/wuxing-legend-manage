// paperdoll.js — 纸娃娃路径 / 目录索引 / 偏移合成 / 缺帧检测纯函数（P2 §4.2–4.3，AB-PLAN-20 D-1）
// 口径来源：docs/并行开发分工-P2-角色外观与R层只读-2026-12-30.md §4.1 / §4.2。
// 纯函数、无 DOM / Vue 依赖，供 PlayerPreview.vue 与 tests/p2_frontend.test.mjs 共用。
// 注意：叠层偏移来自 *_variants.json 的 layer_offsets，仅「近似」预览；不做自动错位检测。

export const ACTION_ORDER = ['idle', 'walk', 'run', 'attack', 'hurt', 'death', 'combat1', 'combat2', 'combat4'];
export const LAYER_ORDER = ['body', 'cloth', 'helmet', 'weapon'];
export const DIR_ORDER = ['down', 'down-left', 'left', 'up-left', 'up', 'up-right', 'right', 'down-right'];
export const APPROX_NOTE = '按 variants 偏移近似，未做实机逐帧核验';
export const APPROXIMATE = true;

// 方向别名：variants 里 layer_offsets 用 down_left（下划线），spec.direction_order 用 down-left（连字符）
const DIR_ALIAS = (() => {
  const m = new Map();
  DIR_ORDER.forEach((facing, idx) => {
    const compact = facing.replace(/-/g, '');
    m.set(facing, facing);
    m.set(facing.replace(/-/g, '_'), facing);
    m.set(compact, facing);
    m.set(`d${String(idx).padStart(2, '0')}`, facing);
    m.set(String(idx), facing);
  });
  return m;
})();

const DIR_INDEX = new Map(DIR_ORDER.map((f, i) => [f, i]));
const ACTION_SET = new Set(ACTION_ORDER);
const LAYER_SET = new Set(LAYER_ORDER);
const CLASS_RE = /^[a-z0-9_-]+$/i;

export function normalizeFacing(dir) {
  if (dir === undefined || dir === null || dir === '') return '';
  if (typeof dir === 'number') return DIR_ORDER[dir] || '';
  const key = String(dir).trim().toLowerCase();
  return DIR_ALIAS.get(key) || '';
}

export function facingIndex(dir) {
  const facing = normalizeFacing(dir);
  return facing ? DIR_INDEX.get(facing) : -1;
}

function normShape(shape) {
  if (shape === undefined || shape === null || shape === '') return '0';
  return String(shape);
}

function normSex(sex) {
  return String(sex || 'male').toLowerCase() === 'female' ? 'female' : 'male';
}

function normClass(cls) {
  return String(cls || '').trim().toLowerCase();
}

function dirFileToken(dir) {
  const facing = normalizeFacing(dir);
  if (!facing) return '';
  return `d${String(DIR_INDEX.get(facing)).padStart(2, '0')}`;
}

// 帧文件相对项目根目录的路径（§4.2）：
// assets/player/<class>/layers/<layer>/strips[_<shape>]/<action>/<action>_d<NN>.png
// 女性角色资源实际位于 assets/player_female/<class>/（与 player 同构）。
export function buildFramePath({ class: cls, sex = 'male', layer = 'body', shape = 0, action = 'idle', dir = 'down', frame = 0 } = {}) {
  const c = normClass(cls);
  const s = normSex(sex);
  const l = String(layer || 'body').toLowerCase();
  const a = String(action || 'idle').toLowerCase();
  if (!CLASS_RE.test(c)) return '';
  if (!LAYER_SET.has(l)) return '';
  if (!ACTION_SET.has(a)) return '';
  const dToken = dirFileToken(dir);
  if (!dToken) return '';
  const frameNum = Number(frame);
  if (!Number.isInteger(frameNum) || frameNum < 0) return '';
  const shapeKey = normShape(shape);
  if (!/^\d+$/.test(shapeKey)) return '';
  const stripsDir = shapeKey === '0' ? 'strips' : `strips_${shapeKey}`;
  const root = s === 'female' ? 'player_female' : 'player';
  return `assets/${root}/${c}/layers/${l}/${stripsDir}/${a}/${a}_${dToken}.png`;
}

// 把项目内相对路径转成素材直链（img / fetch 可用）；token / project 可选，沿用 api.js 的 query 约定
export function mediaUrlForPath(relPath, { token = '', project = '' } = {}) {
  if (!relPath) return '';
  const q = new URLSearchParams({ path: String(relPath) });
  if (token) q.set('token', token);
  if (project) q.set('project', project);
  return '/api/media/file?' + q.toString();
}

// 按命名规则拼帧 URL（帧序号只做合法性校验；同一方向的动作条带 PNG 承载全部帧）
export function buildFrameUrl(opts = {}) {
  const rel = buildFramePath(opts);
  if (!rel) return '';
  return mediaUrlForPath(rel, { token: opts.token || '', project: opts.project || '' });
}

function normalizeOffset(v) {
  if (Array.isArray(v) && v.length >= 2) {
    const x = Number(v[0]);
    const y = Number(v[1]);
    return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
  }
  if (v && typeof v === 'object') {
    const x = Number(v.x ?? v.dx ?? 0);
    const y = Number(v.y ?? v.dy ?? 0);
    return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
  }
  return [0, 0];
}

function entryOffsets(entry) {
  if (!entry) return [];
  if (Array.isArray(entry)) return entry.map(normalizeOffset);
  if (typeof entry !== 'object') return [];
  if (Array.isArray(entry.frames)) {
    return entry.frames.map((f) => normalizeOffset(f && (f.offset ?? f.offsets ?? f)));
  }
  if (Array.isArray(entry.offsets)) return entry.offsets.map(normalizeOffset);
  if (entry.offset !== undefined) return [normalizeOffset(entry.offset)];
  return [];
}

// 偏移合成：
//  - 单个方向条目（{frames:[{offset:[x,y]}]}）→ 每帧偏移数组 [[dx,dy], ...]
//  - 方向条目数组（多层）→ 逐帧把各层偏移相加（缺帧/缺偏移按 [0,0]）
//  - 传入 frameCount 时补齐到该帧数（补 [0,0]）；不传则取输入最大长度
export function composeOffsets(entry, frameCount) {
  const want = Number.isInteger(frameCount) && frameCount >= 0 ? frameCount : null;
  if (Array.isArray(entry) && entry.some((e) => e && typeof e === 'object' && !Array.isArray(e) && (Array.isArray(e.frames) || Array.isArray(e.offsets) || e.offset !== undefined))) {
    // 多层条目数组：逐帧求和
    const lists = entry.map(entryOffsets);
    const len = want ?? lists.reduce((mx, l) => Math.max(mx, l.length), 0);
    const out = [];
    for (let i = 0; i < len; i++) {
      let x = 0;
      let y = 0;
      for (const l of lists) {
        const o = l[i] || [0, 0];
        x += o[0];
        y += o[1];
      }
      out.push([x, y]);
    }
    return out;
  }
  const base = entryOffsets(entry);
  const len = want ?? base.length;
  const out = [];
  for (let i = 0; i < len; i++) out.push(base[i] ? [base[i][0], base[i][1]] : [0, 0]);
  return out;
}

function canonicalFacing(facing, index) {
  const f = normalizeFacing(facing);
  if (f) return f;
  if (Number.isInteger(index) && DIR_ORDER[index]) return DIR_ORDER[index];
  return String(facing || '');
}

function orderRank(order, v) {
  const i = order.indexOf(v);
  return i === -1 ? order.length : i;
}

function cmpOrder(order) {
  return (a, b) => {
    const d = orderRank(order, a) - orderRank(order, b);
    if (d !== 0) return d;
    return String(a).localeCompare(String(b), 'zh-CN');
  };
}

function dirKey({ class: cls, sex, layer, shape, action, dir }) {
  return [normClass(cls), normSex(sex), String(layer || '').toLowerCase(), normShape(shape), String(action || '').toLowerCase(), normalizeFacing(dir) || String(dir || '')].join('|');
}

function frameKey(opts, frame) {
  return dirKey(opts) + '|' + String(frame);
}

function normalizeFrame(frame, meta) {
  const src = frame && typeof frame === 'object' ? frame : {};
  const rel = typeof src.path === 'string' ? src.path : '';
  const url = src.url || (rel ? mediaUrlForPath(rel, meta.mediaOpts) : buildFrameUrl({ ...meta, ...src }));
  const offset = normalizeOffset(src.offset);
  const out = { ...src, path: rel, missing: src.missing === true, offset, url };
  if (src.w !== undefined) out.w = Number(src.w);
  if (src.h !== undefined) out.h = Number(src.h);
  return out;
}

// 目录索引：规范化 catalog 并提供按 class/sex/layer/shape/action/dir/frame 查询
export function buildCatalogIndex(catalog) {
  const src = catalog && typeof catalog === 'object' ? catalog : {};
  const rawClasses = Array.isArray(src.classes) ? src.classes : [];
  const mediaOpts = src.media || {};
  const normalized = [];
  const byDir = new Map();
  const byFrame = new Map();
  const dirsOrdered = [];

  for (const rc of rawClasses) {
    if (!rc || typeof rc !== 'object') continue;
    const cls = normClass(rc.class);
    const sex = normSex(rc.sex);
    const layersRaw = Array.isArray(rc.layers) ? rc.layers : [];
    const layers = layersRaw
      .filter((l) => l && l.layer)
      .slice()
      .sort((a, b) => orderRank(LAYER_ORDER, String(a.layer).toLowerCase()) - orderRank(LAYER_ORDER, String(b.layer).toLowerCase()))
      .map((rl) => {
        const layer = String(rl.layer).toLowerCase();
        const shapes = (Array.isArray(rl.shapes) ? rl.shapes : [])
          .filter(Boolean)
          .map((rs) => {
            const shape = normShape(rs.shape);
            const actions = (Array.isArray(rs.actions) ? rs.actions : [])
              .filter(Boolean)
              .map((ra) => {
                const action = String(ra.action || '').toLowerCase();
                const actionMeta = { class: cls, sex, layer, shape, action };
                const dirs = (Array.isArray(ra.dirs) ? ra.dirs : [])
                  .filter(Boolean)
                  .map((rd, di) => {
                    const facing = canonicalFacing(rd.facing, rd.index ?? di);
                    const index = Number.isInteger(rd.index) ? rd.index : (DIR_INDEX.has(facing) ? DIR_INDEX.get(facing) : di);
                    const meta = { ...actionMeta, dir: facing, index };
                    const frames = (Array.isArray(rd.frames) ? rd.frames : []).map((rf) => normalizeFrame(rf, meta));
                    const dirEntry = {
                      ...rd,
                      index,
                      file: rd.file || dirFileToken(facing),
                      facing,
                      frames,
                      action,
                      layer,
                      shape,
                      class: cls,
                      sex,
                    };
                    dirEntry.key = dirKey({ class: cls, sex, layer, shape, action, dir: facing });
                    if (!dirEntry.path) dirEntry.path = buildFramePath({ class: cls, sex, layer, shape, action, dir: facing, frame: 0 }).replace(/\/[^/]+$/, '');
                    byDir.set(dirEntry.key, dirEntry);
                    frames.forEach((f, fi) => {
                      const entry = {
                        ...f,
                        class: cls,
                        sex,
                        layer,
                        shape,
                        action,
                        dir: facing,
                        dirIndex: index,
                        file: dirEntry.file,
                        frame: fi,
                      };
                      byFrame.set(frameKey(meta, fi), entry);
                    });
                    dirsOrdered.push(dirEntry);
                    return dirEntry;
                  })
                  .sort((a, b) => (a.index - b.index) || orderRank(DIR_ORDER, a.facing) - orderRank(DIR_ORDER, b.facing));
                return {
                  ...ra,
                  action,
                  frames: ra.frames !== undefined ? Number(ra.frames) : undefined,
                  dirs,
                };
              })
              .sort((a, b) => cmpOrder(ACTION_ORDER)(a.action, b.action));
            return { ...rs, shape, actions };
          })
          .sort((a, b) => Number(a.shape) - Number(b.shape));
        return { ...rl, layer, shapes };
      });
    normalized.push({ ...rc, class: cls, sex, key: `${cls}|${sex}`, layers });
  }

  const index = {
    raw: catalog || null,
    summary: src.summary || {},
    specFile: src.spec_file || src.specFile || '',
    classes: normalized,
    byDir,
    byFrame,
    dirs: dirsOrdered,
    getDir(opts = {}) {
      return byDir.get(dirKey(opts)) || null;
    },
    getFrame(opts = {}) {
      const frame = opts.frame === undefined ? 0 : Number(opts.frame);
      return byFrame.get(frameKey(opts, frame)) || null;
    },
    lookup: null,
  };
  index.lookup = index.getFrame;
  return index;
}

function issueBase(extra) {
  return {
    code: '',
    class: '',
    sex: '',
    layer: '',
    shape: null,
    action: null,
    dir: null,
    frame: null,
    path: '',
    message: '',
    ...extra,
  };
}

// 检测口径与后端 GET /api/player/check 对齐（§4.1）：
// missing_layer / missing_action / missing_dir / missing_frame / size_mismatch
// 不提供「错位检测」；结果固定 approximate:true。
export function checkIssues(catalog) {
  const src = catalog && typeof catalog === 'object' ? catalog : {};
  const classes = Array.isArray(src.classes) ? src.classes : [];
  const checked = { classes: 0, layers: 0, shapes: 0, actions: 0, dirs: 0, frames: 0 };
  const counts = { total: 0, missing_layer: 0, missing_action: 0, missing_dir: 0, missing_frame: 0, size_mismatch: 0 };
  const issues = [];
  const push = (code, extra) => {
    counts[code] = (counts[code] || 0) + 1;
    counts.total += 1;
    issues.push(issueBase({ code, ...extra }));
  };

  for (const rc of classes) {
    if (!rc || typeof rc !== 'object') continue;
    const cls = normClass(rc.class);
    const sex = normSex(rc.sex);
    checked.classes += 1;
    const layerMap = new Map();
    for (const rl of Array.isArray(rc.layers) ? rc.layers : []) {
      if (!rl || !rl.layer) continue;
      const layer = String(rl.layer).toLowerCase();
      if (!layerMap.has(layer)) layerMap.set(layer, rl);
    }

    for (const layer of LAYER_ORDER) {
      const rl = layerMap.get(layer);
      const shapes = rl && Array.isArray(rl.shapes) ? rl.shapes : [];
      if (!rl || shapes.length === 0) {
        push('missing_layer', {
          class: cls,
          sex,
          layer,
          shape: null,
          message: `缺少图层：${layer}`,
        });
        continue;
      }
      checked.layers += 1;

      for (const rs of shapes) {
        if (!rs || typeof rs !== 'object') continue;
        const shape = normShape(rs.shape);
        checked.shapes += 1;
        const actionMap = new Map();
        for (const ra of Array.isArray(rs.actions) ? rs.actions : []) {
          if (!ra || !ra.action) continue;
          const action = String(ra.action).toLowerCase();
          if (!actionMap.has(action)) actionMap.set(action, ra);
        }

        for (const action of ACTION_ORDER) {
          const ra = actionMap.get(action);
          if (!ra) {
            push('missing_action', {
              class: cls,
              sex,
              layer,
              shape,
              action,
              message: `缺少动作：${layer}/${shape}/${action}`,
            });
            continue;
          }
          checked.actions += 1;
          const dirs = Array.isArray(ra.dirs) ? ra.dirs : [];
          const dirMap = new Map();
          for (const rd of dirs) {
            if (!rd || typeof rd !== 'object') continue;
            const facing = canonicalFacing(rd.facing, rd.index);
            if (facing && !dirMap.has(facing)) dirMap.set(facing, rd);
          }
          const maxFrames = dirs.reduce((mx, rd) => Math.max(mx, Array.isArray(rd && rd.frames) ? rd.frames.length : 0), 0);
          const expectedFrames = Math.max(Number(ra.frames) || 0, maxFrames);

          for (const facing of DIR_ORDER) {
            const rd = dirMap.get(facing);
            if (!rd) {
              push('missing_dir', {
                class: cls,
                sex,
                layer,
                shape,
                action,
                dir: facing,
                message: `缺少方向：${layer}/${shape}/${action}/${facing}`,
              });
              continue;
            }
            checked.dirs += 1;
            const frames = Array.isArray(rd.frames) ? rd.frames : [];
            const relDir = buildFramePath({ class: cls, sex, layer, shape, action, dir: facing, frame: 0 }).replace(/\/[^/]+$/, '');

            // 同方向内帧尺寸一致性（各层 cell 尺寸本就不同，不做跨层比较）
            let baseSize = null;
            for (const rf of frames) {
              if (rf && Number.isFinite(Number(rf.w)) && Number.isFinite(Number(rf.h)) && rf.w !== undefined && rf.h !== undefined) {
                baseSize = { w: Number(rf.w), h: Number(rf.h) };
                break;
              }
            }

            for (let fi = 0; fi < frames.length; fi++) {
              const rf = frames[fi] || {};
              checked.frames += 1;
              const path = rf.path || `${relDir}/${action}_${dirFileToken(facing)}.png`;
              if (rf.missing === true) {
                push('missing_frame', {
                  class: cls,
                  sex,
                  layer,
                  shape,
                  action,
                  dir: facing,
                  frame: fi,
                  path,
                  message: `缺帧：${path} 第 ${fi} 帧`,
                });
                continue;
              }
              let sizeBad = rf.size_mismatch === true;
              if (!sizeBad && rf.w !== undefined && rf.h !== undefined) {
                const w = Number(rf.w);
                const h = Number(rf.h);
                if (rf.expected_w !== undefined && Number(rf.expected_w) !== w) sizeBad = true;
                if (rf.expected_h !== undefined && Number(rf.expected_h) !== h) sizeBad = true;
                if (!sizeBad && baseSize && (w !== baseSize.w || h !== baseSize.h)) sizeBad = true;
              }
              if (sizeBad) {
                push('size_mismatch', {
                  class: cls,
                  sex,
                  layer,
                  shape,
                  action,
                  dir: facing,
                  frame: fi,
                  path,
                  message: `帧尺寸不一致：${path} 第 ${fi} 帧（${rf.w ?? '?'}×${rf.h ?? '?'}）`,
                });
              }
            }

            // 方向帧数少于动作声明帧数 → 缺帧
            if (frames.length < expectedFrames) {
              for (let fi = frames.length; fi < expectedFrames; fi++) {
                const path = `${relDir}/${action}_${dirFileToken(facing)}.png`;
                push('missing_frame', {
                  class: cls,
                  sex,
                  layer,
                  shape,
                  action,
                  dir: facing,
                  frame: fi,
                  path,
                  message: `缺帧：${path} 第 ${fi} 帧`,
                });
              }
            }
          }
        }
      }
    }
  }

  return {
    checked,
    issues,
    summary: counts,
    approximate: APPROXIMATE,
    note: APPROX_NOTE,
  };
}
