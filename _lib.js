// Shared helpers for the API. Files starting with "_" are not routed by Vercel.
import crypto from 'node:crypto';

const REST_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const SALT = process.env.BLESSING_SALT || 'velora';
export const DAY_MS = 24 * 60 * 60 * 1000;

export const hasRedis = () => Boolean(REST_URL && REST_TOKEN);
/** The in-memory store is for local development only. On Vercel we never fake a shared counter. */
export const storeAvailable = () => hasRedis() || !process.env.VERCEL;

/* ---------------- tiny in-memory store (dev/test only) ---------------- */
const mem = new Map(); // key -> {v, exp}
const alive = (k) => { const e = mem.get(k); if (!e) return null; if (e.exp && e.exp <= Date.now()) { mem.delete(k); return null; } return e; };
export function _resetMemoryStore() { mem.clear(); }

function memCmd(args) {
  const [op, key, ...r] = args; const O = String(op).toUpperCase();
  switch (O) {
    case 'GET': { const e = alive(key); return e ? e.v : null; }
    case 'SET': {
      const nx = r.map(String).includes('NX'); const exI = r.map(String).indexOf('EX');
      if (nx && alive(key)) return null;
      mem.set(key, { v: String(r[0]), exp: exI >= 0 ? Date.now() + Number(r[exI + 1]) * 1000 : 0 }); return 'OK';
    }
    case 'INCR': { const e = alive(key); const n = (e ? Number(e.v) : 0) + 1; mem.set(key, { v: String(n), exp: e ? e.exp : 0 }); return n; }
    case 'EXPIRE': { const e = alive(key); if (e) e.exp = Date.now() + Number(r[0]) * 1000; return e ? 1 : 0; }
    case 'DEL': { const had = mem.delete(key); return had ? 1 : 0; }
    case 'RPUSH': case 'LPUSH': { const e = alive(key) || { v: [], exp: 0 }; if (O === 'RPUSH') e.v.push(...r); else e.v.unshift(...r.reverse()); mem.set(key, e); return e.v.length; }
    case 'LRANGE': { const e = alive(key); if (!e) return []; const a = Number(r[0]), b = Number(r[1]); return e.v.slice(a, b === -1 ? undefined : b + 1); }
    case 'LREM': { const e = alive(key); if (!e) return 0; const before = e.v.length; e.v = e.v.filter((x) => x !== r[1]); return before - e.v.length; }
    case 'LTRIM': { const e = alive(key); if (e) { const a = Number(r[0]), b = Number(r[1]); e.v = e.v.slice(a, b === -1 ? undefined : b + 1); } return 'OK'; }
    case 'HINCRBY': { const e = alive(key) || { v: {}, exp: 0 }; e.v[r[0]] = (Number(e.v[r[0]]) || 0) + Number(r[1]); mem.set(key, e); return e.v[r[0]]; }
    case 'EVAL': { // atomic "claim a blessing" script, mirrored in JS
      const [, , , lock, count, ttl, now] = args; // EVAL script 2 lock count ttl now
      if (alive(lock)) return -1;
      mem.set(lock, { v: String(now), exp: Date.now() + Number(ttl) * 1000 });
      return memCmd(['INCR', count]);
    }
    default: throw new Error('mem: unsupported ' + op);
  }
}

async function restCmd(args) {
  const res = await fetch(REST_URL, { method: 'POST', headers: { Authorization: `Bearer ${REST_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await res.json();
  if (!res.ok || j.error) throw new Error('redis: ' + (j.error || res.status));
  return j.result;
}
export async function cmd(...args) { return hasRedis() ? restCmd(args) : memCmd(args); }

// KEYS[1]=per-visitor lock, KEYS[2]=global counter. Lock + increment happen atomically, exactly once.
const CLAIM_LUA = `if redis.call('SET', KEYS[1], ARGV[2], 'NX', 'EX', ARGV[1]) then return redis.call('INCR', KEYS[2]) else return -1 end`;
export async function claimBlessing(lockKey, countKey, now) {
  return Number(await cmd('EVAL', CLAIM_LUA, 2, lockKey, countKey, String(DAY_MS / 1000), String(now)));
}

/* ---------------- http helpers ---------------- */
export const sha = (s) => crypto.createHash('sha256').update(SALT + '|' + s).digest('hex').slice(0, 32);
export function parseCookies(req) {
  const out = {}; String(req.headers.cookie || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
export function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xf || req.socket?.remoteAddress || 'unknown';
}
export function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}
export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 4096) return {}; chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}
/** Anonymous visitor token: random id in a secure, HttpOnly cookie. Only a salted hash is ever stored. */
export function visitor(req) {
  const c = parseCookies(req).nk_v;
  const valid = typeof c === 'string' && /^[a-f0-9]{32}$/.test(c);
  const token = valid ? c : crypto.randomBytes(16).toString('hex');
  const secure = process.env.VERCEL || String(req.headers['x-forwarded-proto']) === 'https' ? '; Secure' : '';
  const setCookie = valid ? null : `nk_v=${token}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`;
  return { token, hash: sha('v:' + token), setCookie, isNew: !valid };
}
export function sameOrigin(req) {
  const o = req.headers.origin; if (!o) return true;
  try { return new URL(o).host === String(req.headers.host); } catch { return false; }
}
/** Fixed-window rate limit per hashed IP. Returns true when the request is allowed. */
export async function rateLimit(req, bucket, limit, windowSec = 60) {
  const key = `rl:${bucket}:${sha('ip:' + clientIp(req))}:${Math.floor(Date.now() / (windowSec * 1000))}`;
  const n = await cmd('INCR', key); if (n === 1) await cmd('EXPIRE', key, windowSec * 2);
  return n <= limit;
}
export function adminOk(req) {
  const want = process.env.ADMIN_TOKEN || ''; if (!want) return null; // null = not configured
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(sha('a:' + got)), b = Buffer.from(sha('a:' + want));
  return crypto.timingSafeEqual(a, b);
}

/* ---------------- message moderation ---------------- */
const BLOCK = ['fuck', 'shit', 'bitch', 'bastard', 'asshole', 'slut', 'porn', 'sex', 'nude', 'kill', 'suicide', 'rape', 'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'randi', 'gaand', 'lund', 'harami', 'kutta', 'kamina'];
export function checkMessage(raw) {
  const t = String(raw || '').replace(/\s+/g, ' ').trim();
  if (t.length < 3) return { ok: false, reason: 'too_short' };
  if (t.length > 140) return { ok: false, reason: 'too_long' };
  if (/https?:|www\.|\.com|\.in\b|@\w|t\.me/i.test(t)) return { ok: false, reason: 'no_links' };
  if (/\d{6,}/.test(t.replace(/[\s-]/g, ''))) return { ok: false, reason: 'no_personal_info' };
  const low = t.toLowerCase();
  if (BLOCK.some((w) => low.includes(w))) return { ok: false, reason: 'not_kind' };
  return { ok: true, text: t };
}
