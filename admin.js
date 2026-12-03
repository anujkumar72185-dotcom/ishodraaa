import { cmd, send, readJson, sameOrigin, rateLimit, adminOk, storeAvailable } from './_lib.js';

// Moderation endpoint. Protected by the ADMIN_TOKEN env var (Bearer token). Used by /admin.html.
const parse = (rows) => rows.map((r) => { try { return JSON.parse(r); } catch { return null; } }).filter(Boolean);

export default async function handler(req, res) {
  try {
    if (!storeAvailable()) return send(res, 503, { error: 'not_configured' });
    if (!(await rateLimit(req, 'a', 30))) return send(res, 429, { error: 'slow_down' });
    const ok = adminOk(req);
    if (ok === null) return send(res, 503, { error: 'admin_not_configured' });
    if (!ok) return send(res, 401, { error: 'unauthorized' });

    if (req.method === 'GET') {
      const [pending, approved] = await Promise.all([cmd('LRANGE', 'msg:pending', 0, -1), cmd('LRANGE', 'msg:approved', 0, -1)]);
      return send(res, 200, { pending: parse(pending), approved: parse(approved), count: Number(await cmd('GET', 'bl:count')) || 0 });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method' });
    if (!sameOrigin(req)) return send(res, 403, { error: 'origin' });
    const { action, id } = await readJson(req);
    const find = async (key) => (await cmd('LRANGE', key, 0, -1)).find((r) => { try { return JSON.parse(r).id === id; } catch { return false; } });
    if (action === 'approve') {
      const raw = await find('msg:pending'); if (!raw) return send(res, 404, { error: 'not_found' });
      await cmd('LREM', 'msg:pending', 0, raw); await cmd('LPUSH', 'msg:approved', raw); await cmd('LTRIM', 'msg:approved', 0, 49);
      return send(res, 200, { ok: true });
    }
    if (action === 'reject') { const raw = await find('msg:pending'); if (raw) await cmd('LREM', 'msg:pending', 0, raw); return send(res, 200, { ok: true }); }
    if (action === 'remove') { const raw = await find('msg:approved'); if (raw) await cmd('LREM', 'msg:approved', 0, raw); return send(res, 200, { ok: true }); }
    return send(res, 400, { error: 'bad_action' });
  } catch (e) {
    console.error('admin error', e.message);
    return send(res, 500, { error: 'server' });
  }
}
