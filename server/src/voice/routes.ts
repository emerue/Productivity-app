import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { applyVoiceWords } from '@frog/shared';
import { z } from 'zod';
import type { Logger, StoreManager } from '../store/manager.js';
import {
  addTask,
  applyAction,
  clockAt,
  findTask,
  VOICE_ACTIONS,
  VOICE_VIEWS,
  viewTasks,
  type VoiceOutcome,
} from './logic.js';

/**
 * /api/voice: Siri Shortcuts add and update tasks with a bearer token
 * (VOICE_TOKEN), separate from the sign-in cookie. Every request is logged
 * (never the token); failed tokens are rate-limited hard.
 */

const AddSchema = z.object({ title: z.string().max(2000) });
const UpdateSchema = z
  .object({
    id: z.string().max(100).optional(),
    task: z.string().max(500).optional(),
    action: z.enum(VOICE_ACTIONS),
    value: z.string().max(500).optional(),
  })
  .refine((b) => b.id || b.task, { message: 'Give the task id or what it is called.' });

const digest = (s: string) => createHash('sha256').update(s).digest();

export function voiceRouter(o: {
  token: string | null;
  manager: StoreManager;
  logger: Logger;
  now?: () => Date;
}) {
  const now = o.now ?? (() => new Date());
  const expected = o.token ? digest(o.token) : null;
  const router = express.Router();

  // One log line per request: what was asked and what Frog said back.
  router.use((req, res, next) => {
    const started = Date.now();
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.on('finish', () => {
      o.logger.info(
        `voice ${JSON.stringify({
          method: req.method,
          path: req.path,
          ip: req.ip,
          status: res.statusCode,
          ms: Date.now() - started,
          action: body.action,
          said: body.title ?? body.task,
          value: body.value,
          view: req.query.view,
          result: res.locals.say,
        })}`,
      );
    });
    next();
  });

  const send = (
    res: Response,
    status: number,
    payload: { say: string; [key: string]: unknown },
  ) => {
    res.locals.say = payload.say;
    res.status(status).json(payload);
  };

  // Wrong tokens: 10 per 15 minutes per address, then locked out.
  router.use(
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 10,
      requestWasSuccessful: (_req, res) => res.statusCode !== 401,
      skipSuccessfulRequests: true,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, res) => send(res, 429, { say: 'Too many wrong tokens. Wait 15 minutes.' }),
    }),
  );
  // Everything: 60 a minute is far more than a person talks.
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: 60,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, res) => send(res, 429, { say: 'Slow down a little, then try again.' }),
    }),
  );

  router.use((req, res, next) => {
    if (!expected) {
      send(res, 503, { say: 'Voice is not set up on the server.' });
      return;
    }
    const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '');
    if (!m || !timingSafeEqual(digest(m[1]!), expected)) {
      send(res, 401, { say: 'Frog did not accept the token.' });
      return;
    }
    next();
  });

  // The user's voice words ("ace core" → "Acecore") on everything said.
  const fix = (said: string) => applyVoiceWords(said, o.manager.store.settings.voiceWords);

  const reply = (res: Response, r: VoiceOutcome, okStatus = 200) => {
    if (!r.ok) {
      send(res, r.status, { ok: false, say: r.say, ...(r.choices ? { choices: r.choices } : {}) });
      return;
    }
    if (r.edit) commit(o.manager, r.edit);
    send(res, okStatus, {
      ok: true,
      say: r.say,
      ...(r.task ? { id: r.task.id, title: r.task.title } : {}),
    });
  };

  router.get('/tasks', (req: Request, res) => {
    const view = VOICE_VIEWS.find((v) => v === req.query.view) ?? 'today';
    const r = viewTasks(o.manager.store, view, now());
    send(res, 200, r);
  });

  router.post('/tasks', (req, res) => {
    const body = AddSchema.safeParse(req.body);
    if (!body.success) {
      send(res, 400, { ok: false, say: 'Send {"title": "..."}.' });
      return;
    }
    reply(res, addTask(o.manager.store, fix(body.data.title), now()), 201);
  });

  router.post('/tasks/update', (req, res) => {
    const body = UpdateSchema.safeParse(req.body);
    if (!body.success) {
      send(res, 400, {
        ok: false,
        say: `Send {"task" or "id", "action", "value"}. Actions: ${VOICE_ACTIONS.join(', ')}.`,
      });
      return;
    }
    const { id, action } = body.data;
    const said = fix(body.data.task ?? '');
    const value = fix(body.data.value ?? '');
    const store = o.manager.store;
    const at = now();
    let task;
    if (id) {
      task = store.tasks[id];
      if (!task || task.deleted) {
        send(res, 404, { ok: false, say: 'That task is gone.' });
        return;
      }
    } else {
      const found = findTask(
        store,
        said,
        clockAt(store, at).today,
        action === 'reopen' ? 'done' : 'open',
      );
      if ('ok' in found) {
        reply(res, found);
        return;
      }
      task = found;
    }
    reply(res, applyAction(store, task, action, value, at));
  });

  return router;
}

/** Commits an edit as if a device had synced it; clients pick it up on their next sync. */
function commit(manager: StoreManager, edit: Edit) {
  manager.sync({
    sinceRev: manager.store.rev,
    changes: {
      lists: edit.lists ?? [],
      tasks: edit.tasks ?? [],
      days: edit.days ?? [],
      focusSessions: edit.focusSessions ?? [],
      ...(edit.settings ? { settings: edit.settings } : {}),
    },
  });
}

type Edit = NonNullable<Extract<VoiceOutcome, { ok: true }>['edit']>;
