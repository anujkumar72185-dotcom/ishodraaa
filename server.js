// Local dev server: serves /public, mounts /api/* handlers, and falls back to index.html for app routes.
// Uses an in-memory store when no Upstash/Vercel KV env vars are set (local only; never used on Vercel).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 3000;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.txt': 'text/plain', '.ico': 'image/x-icon' };

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/[^a-z-]/g, '');
      const file = path.join(ROOT, 'api', name + '.js');
      if (name.startsWith('_') || !fs.existsSync(file)) { res.statusCode = 404; return res.end('{"error":"not_found"}'); }
      const mod = await import(pathToFileURL(file).href);
      return mod.default(req, res);
    }
    let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let f = path.join(PUB, p);
    if (!f.startsWith(PUB)) { res.statusCode = 403; return res.end(); }
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      if (path.extname(p)) { res.statusCode = 404; return res.end('not found'); }
      f = path.join(PUB, 'index.html'); // client-side routes
    }
    res.setHeader('Content-Type', MIME[path.extname(f)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    fs.createReadStream(f).pipe(res);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer().listen(PORT, () => console.log(`Velora on http://localhost:${PORT}  (store: ${process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL ? 'Redis' : 'in-memory dev store'})`));
}
