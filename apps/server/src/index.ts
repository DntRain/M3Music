import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { ProviderRegistry } from './providers/registry.js';
import { createApiRouter } from './routes/api.js';
import { M3Database } from './storage/db.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST_DIR = path.resolve(MODULE_DIR, '..', '..', 'web', 'dist');

export function createApp(dbPath?: string) {
  const db = new M3Database(dbPath);
  const registry = new ProviderRegistry(db);

  const app = new Hono();
  const publicOrigin = process.env.AOKO_PUBLIC_ORIGIN;
  // Browsers use the same origin (including the Vite proxy). Native clients omit Origin.
  app.use('/api/*', async (c, next) => {
    const origin = c.req.header('origin');
    if (origin && origin !== new URL(c.req.url).origin && origin !== publicOrigin) {
      return c.json({ error: 'Cross-origin API requests are disabled' }, 403);
    }
    await next();
  });

  const api = createApiRouter(db, registry);
  app.route('/api', api);

  if (fs.existsSync(WEB_DIST_DIR)) {
    const relDist = path.relative(process.cwd(), WEB_DIST_DIR) || '.';
    app.use('/*', serveStatic({ root: relDist }));
    app.get('*', async (c, next) => {
      if (c.req.path.startsWith('/api/')) return next();
      const indexHtml = path.join(WEB_DIST_DIR, 'index.html');
      if (fs.existsSync(indexHtml)) {
        const html = fs.readFileSync(indexHtml, 'utf8');
        return c.html(html);
      }
      return next();
    });
  } else {
    app.get('/', (c) =>
      c.json({
        name: 'Aoko Music Server',
        message: 'Frontend build not found. Run `npm run build` or `npm run dev`.',
      }),
    );
  }

  return { app, db, registry };
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  // GUI launchers don't generally inherit an interactive shell's environment.
  if (!process.env.QQMUSIC_API_KEY) {
    const root = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    try {
      process.env.QQMUSIC_API_KEY = fs.readFileSync(path.join(root, 'aoko', 'qqmusic.key'), 'utf8').trim();
    } catch {
      // Optional. The provider can also be configured from Settings.
    }
  }
  const port = Number.parseInt(process.env.PORT ?? '3333', 10);
  const { app } = createApp();
  serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, (info) => {
    console.log(`[Aoko Music] listening on http://127.0.0.1:${info.port}`);
  });
}
