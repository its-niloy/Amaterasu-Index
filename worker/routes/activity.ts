import { Hono } from 'hono';
import type { AppEnv } from '../types';
import { requireAdmin } from '../middleware/auth';
import { readActivity } from '../services/activity';
const activity = new Hono<AppEnv>();
activity.get('/', requireAdmin, async c => c.json(await readActivity(c.env, c.req.query('kind') || '', Math.max(0, Math.trunc(Number(c.req.query('before')) || 0)))));
export default activity;
