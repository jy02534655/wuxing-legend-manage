// original.js — 原版怪物只读接口：A2「按 kind 查怪」的 kind → original_monster_id 映射
import express from 'express';
import { withProject } from './_ctx.js';
import { parseKindMap } from '../core/originalMonsters.js';

const r = express.Router();

// GET /api/original/kind-map → { map: { kind: original_monster_id }, error }
r.get('/kind-map', (req, res) => withProject(req, res, (project) => {
  const { map, error } = parseKindMap(project.path);
  return { map, error, count: Object.keys(map).length };
}));

export default r;
