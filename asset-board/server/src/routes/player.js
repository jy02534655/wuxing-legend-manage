// player.js — P2 C-3：角色外观只读接口（/api/player/catalog、/api/player/check）
import express from 'express';
import { withProject, badRequest } from './_ctx.js';
import { buildCatalog, checkCatalog, PLAYER_CLASSES, PLAYER_LAYERS } from '../core/paperdoll.js';

const r = express.Router();

function validateQuery(req, res) {
  const cls = req.query.class ? String(req.query.class) : '';
  const sex = req.query.sex ? String(req.query.sex) : 'male';
  const layer = req.query.layer ? String(req.query.layer) : '';
  if (cls && !PLAYER_CLASSES.includes(cls)) {
    badRequest(res, [{ field: 'class', message: `class 仅支持 ${PLAYER_CLASSES.join('|')}` }]);
    return null;
  }
  if (sex !== 'male' && sex !== 'female') {
    badRequest(res, [{ field: 'sex', message: 'sex 仅支持 male|female' }]);
    return null;
  }
  if (layer && !PLAYER_LAYERS.includes(layer)) {
    badRequest(res, [{ field: 'layer', message: `layer 仅支持 ${PLAYER_LAYERS.join('|')}` }]);
    return null;
  }
  return {
    class: cls || undefined,
    sex,
    layer: layer || undefined,
    shape: req.query.shape !== undefined && req.query.shape !== '' ? String(req.query.shape) : undefined,
    action: req.query.action ? String(req.query.action) : undefined,
  };
}

r.get('/catalog', (req, res) => withProject(req, res, (project) => {
  const opts = validateQuery(req, res);
  if (!opts) return undefined;
  return buildCatalog(project.path, opts);
}));

r.get('/check', (req, res) => withProject(req, res, (project) => {
  const opts = validateQuery(req, res);
  if (!opts) return undefined;
  return checkCatalog(project.path, opts);
}));

export default r;
