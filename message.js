import crypto from 'node:crypto';
import { cmd, visitor, send, readJson, sameOrigin, rateLimit, storeAvailable, checkMessage } from './_lib.js';

// Optional kind notes. Never public until approved from /admin.html.
export default async function handler(req, res) {
  try {
    if (!storeAvailable()) return send(res, 503, { error: 'not_configured' });
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'method' }, { Allow: 'GET, POST' });
    if (!(await rateLimit(req, 'm' + req.method, req.method === 'POST' ? 10 : 40))) return send(res, 429, { error: 'slow_down' });

    if (req.method === 'GET') {
      const rows = await cmd('LRANGE', 'msg:approved', 0, 19);
      const notes = rows.map((r) => { try { const j = JSON.parse(r); return { id: j.id, t: j.t, ts: j.ts }; } catch { return null; } }).filter(Boolean);
      return send(res, 200, { notes });
    }

    if (!sameOrigin(req)) return send(res, 403, { error: 'origin' });
    const body = await readJson(req);
    if (body.website) return send(res, 200, { ok: true, queued: true }); // honeypot: pretend success, store nothing
    const chk = checkMessage(body.text);
    if (!chk.ok) return send(res, 400, { error: chk.reason });
    const v = visitor(req);
    const hdr = v.setCookie ? { 'Set-Cookie': v.setCookie } : {};
    const ok = await cmd('SET', `msg:v:${v.hash}`, '1', 'NX', 'EX', 86400);
    if (!ok) return send(res, 429, { error: 'one_note_per_day' }, hdr);
    const item = JSON.stringify({ id: crypto.randomBytes(5).toString('hex'), t: chk.text, ts: Date.now() });
    await cmd('RPUSH', 'msg:pending', item);
    return send(res, 200, { ok: true, queued: true }, hdr);
  } catch (e) {
    console.error('message error', e.message);
    return send(res, 500, { error: 'server' });
  }
}
