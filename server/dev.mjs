import { createServer as createHttpServer } from 'node:http';
import { handleApi } from './api.mjs';
import { closePool } from './db.mjs';

process.env.NODE_ENV ??= 'development';

const port = Number(process.env.PORT || 3000);
const httpServer = createHttpServer();
const { createServer: createViteServer } = await import('vite');
const vite = await createViteServer({
  server: { middlewareMode: true, hmr: { server: httpServer } },
  appType: 'spa',
});

httpServer.on('request', (req, res) => {
  if ((req.url || '').split('?')[0].startsWith('/api/')) {
    void handleApi(req, res);
    return;
  }
  vite.middlewares(req, res, (error) => {
    if (error) {
      console.error('[Cineflix] Falha ao servir a interface no Preview.');
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Erro ao carregar Cineflix.');
      }
    }
  });
});

httpServer.listen(port, '0.0.0.0', () => {
  console.log(`[Cineflix] Preview pronto na porta ${port}.`);
});

const close = async () => {
  httpServer.close();
  await vite.close();
  await closePool().catch(() => undefined);
};
process.once('SIGTERM', close);
process.once('SIGINT', close);
