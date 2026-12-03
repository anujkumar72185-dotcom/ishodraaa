import { cmd, visitor, send, readJson, sameOrigin, rateLimit, storeAvailable } from './_lib.js';

// A visitor can report a public note once. Three different reports take it down automatically.
export default async function handler(req, res) {
  try {
    if (!storeAvailable()) return send(res, 503, { error: 'not_configured' });
    if (req.method !== 'POST') return send(res, 405, { error: 'method' }, { Allow: 'POST' });
    if (!sameOrigin(req)) return send(res, 403, { error: 'origin' });
    if (!(await rateLimit(req, 'r', 10))) return send(res, 429, { error: 'slow_down' });
    const { id } = await readJson(req);
    if (!/^[a-f0-9]{10}$/.test(String(id || ''))) return send(res, 400, { error: 'bad_id' });
    const v = visitor(req);
    const hdr = v.setCookie ? { 'Set-Cookie': v.setCookie } : {};
    const first = await cmd('SET', `rep:${id}:${v.hash}`, '1', 'NX', 'EX', 60 * 60 * 24 * 30);
    if (!first) return send(res, 200, { ok: true, already: true }, hdr);
    const n = await cmd('HINCRBY', 'msg:reports', id, 1);
    if (Number(n) >= 3) {
      const rows = await cmd('LRANGE', 'msg:approved', 0, -1);
      for (const r of rows) { try { if (JSON.parse(r).id === id) await cmd('LREM', 'msg:approved', 0, r); } catch { /* skip */ } }
    }
    return send(res, 200, { ok: true }, hdr);
  } catch (e) {
    console.error('report error', e.message);
    return send(res, 500, { error: 'server' });
  }
}
