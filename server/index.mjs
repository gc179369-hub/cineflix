import { createServer } from 'node:http';
import { createReadStream, promises as fs } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { handleApi } from './api.mjs';
import { closePool } from './db.mjs';

const port = Number(process.env.PORT || 3000);
const staticRoot = resolve(process.cwd(), 'dist');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const server = createServer(async (req, res) => {
  if ((req.url || '').split('?')[0].startsWith('/api/')) {
    await handleApi(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url || '/', 'http://cineflix.local').pathname);
  } catch {
    res.writeHead(400);
    res.end('Solicitação inválida.');
    return;
  }

  const candidate = resolve(staticRoot, `.${pathname}`);
  if (candidate !== staticRoot && !candidate.startsWith(`${staticRoot}${sep}`)) {
    res.writeHead(403);
    res.end('Acesso negado.');
    return;
  }

  let filePath = candidate;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) filePath = resolve(staticRoot, 'index.html');
  } catch {
    filePath = resolve(staticRoot, 'index.html');
  }

  try {
    const stat = await fs.stat(filePath);
    res.writeHead(200, {
      'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': filePath.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Interface Cineflix indisponível.');
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`[Cineflix] Servidor pronto na porta ${port}.`);
});

const close = async () => {
  server.close();
  await closePool().catch(() => undefined);
};
process.once('SIGTERM', close);
process.once('SIGINT', close);
