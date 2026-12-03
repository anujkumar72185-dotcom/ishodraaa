import { DAY_MS, cmd, claimBlessing, visitor, send, sameOrigin, rateLimit, storeAvailable } from './_lib.js';

export default async function handler(req, res) {
  try {
    if (!storeAvailable()) return send(res, 503, { error: 'not_configured' });
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'method' }, { Allow: 'GET, POST' });
    if (!(await rateLimit(req, req.method === 'POST' ? 'bp' : 'bg', req.method === 'POST' ? 8 : 60))) return send(res, 429, { error: 'slow_down' });
    const v = visitor(req);
    const hdr = v.setCookie ? { 'Set-Cookie': v.setCookie } : {};
    const lockKey = `bl:v:${v.hash}`;

    if (req.method === 'GET') {
      const count = Number(await cmd('GET', 'bl:count')) || 0;
      const sentAt = Number(await cmd('GET', lockKey)) || 0;
      const nextAt = sentAt ? sentAt + DAY_MS : 0;
      return send(res, 200, { count, canBless: !(nextAt > Date.now()), nextAt: nextAt > Date.now() ? nextAt : 0 }, hdr);
    }

    if (!sameOrigin(req)) return send(res, 403, { error: 'origin' });
    const now = Date.now();
    const n = await claimBlessing(lockKey, 'bl:count', now);
    if (n === -1) {
      const sentAt = Number(await cmd('GET', lockKey)) || now;
      return send(res, 429, { error: 'already_blessed', nextAt: sentAt + DAY_MS }, hdr);
    }
    return send(res, 200, { ok: true, count: n, nextAt: now + DAY_MS }, hdr);
  } catch (e) {
    console.error('blessing error', e.message);
    return send(res, 500, { error: 'server' });
  }
}
