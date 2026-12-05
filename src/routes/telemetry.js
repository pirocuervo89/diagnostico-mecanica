import express from 'express';
import { recordVisit, recordError, userFromSession } from '../lib/forum_db.js';

const router = express.Router();

// Límite en memoria por IP para que la telemetría no se pueda usar como spam.
const hits = new Map();
function allow(name, max, windowMs) {
  return (req, res, next) => {
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'anon';
    const key = `${name}:${ip}`;
    const now = Date.now();
    if (hits.size > 2000) {
      for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    }
    const item = hits.get(key);
    if (!item || item.reset < now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    item.count += 1;
    if (item.count > max) {
      return res.status(429).json({ error: 'Demasiadas peticiones.' });
    }
    next();
  };
}

function sessionUser(req) {
  const raw = String(req.headers.cookie || '');
  const part = raw.split(';').map(value => value.trim()).find(value => value.startsWith('dym_forum_session='));
  if (!part) return null;
  try {
    return userFromSession(decodeURIComponent(part.slice('dym_forum_session='.length)));
  } catch {
    return null;
  }
}

// Se llama desde el navegador al cambiar de sección de la app.
router.post('/visit', allow('visit', 60, 60_000), (req, res) => {
  const view = String(req.body?.view || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{2,40}$/.test(view)) {
    return res.status(400).json({ error: 'Vista no válida.' });
  }
  recordVisit({
    kind: 'view',
    path: `#${view}`,
    ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '',
    userAgent: req.headers['user-agent'],
    referrer: req.headers.referer,
    country: req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || '',
    user: sessionUser(req)
  });
  return res.json({ ok: true });
});

// Errores reales de JavaScript, promesas y GPS. Sin IP ni datos personales.
router.post('/telemetry', allow('telemetry', 20, 60_000), (req, res) => {
  const message = String(req.body?.message || '').trim();
  if (!message) {
    return res.status(400).json({ error: 'Falta el mensaje.' });
  }
  const kind = String(req.body?.kind || 'error').trim().toLowerCase();
  recordError({
    kind: /^[a-z-]{2,20}$/.test(kind) ? kind : 'error',
    message: message.slice(0, 500),
    path: String(req.body?.path || '').slice(0, 160),
    stack: String(req.body?.stack || '').slice(0, 2000),
    userAgent: req.headers['user-agent']
  });
  return res.json({ ok: true });
});

export default router;
