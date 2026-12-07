import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { attachApiRoutes } from './api/index.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();

async function startServer(): Promise<void> {
  const app = express();
  attachApiRoutes(app);

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(ROOT_DIR, 'dist'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });

    app.get(['/admin', '/admin/'], async (req, res, next) => {
      try {
        const adminHtml = fs.readFileSync(path.resolve(ROOT_DIR, 'admin.html'), 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, adminHtml);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').end(transformed);
      } catch (err) {
        next(err);
      }
    });

    const legalRoutes: Record<string, string> = {
      '/mentions-legales': 'mentions-legales.html',
      '/mentions-legales/': 'mentions-legales.html',
      '/politique-confidentialite': 'politique-confidentialite.html',
      '/politique-confidentialite/': 'politique-confidentialite.html',
      '/conditions-generales-de-vente': 'cgv.html',
      '/conditions-generales-de-vente/': 'cgv.html',
    };

    app.get(Object.keys(legalRoutes), async (req, res, next) => {
      try {
        const fileName = legalRoutes[req.path];
        const legalHtml = fs.readFileSync(path.resolve(ROOT_DIR, fileName), 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, legalHtml);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').end(transformed);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);

    app.get('/', async (req, res, next) => {
      try {
        const indexHtml = fs.readFileSync(path.resolve(ROOT_DIR, 'index.html'), 'utf8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, indexHtml);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').end(transformed);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir, { index: false, maxAge: '30d' }));

    app.get(['/admin', '/admin/'], (_req, res) => {
      res.sendFile(path.resolve(distDir, 'admin.html'));
    });

    app.get(['/mentions-legales', '/mentions-legales/'], (_req, res) => {
      res.sendFile(path.resolve(distDir, 'mentions-legales.html'));
    });

    app.get(['/politique-confidentialite', '/politique-confidentialite/'], (_req, res) => {
      res.sendFile(path.resolve(distDir, 'politique-confidentialite.html'));
    });

    app.get(['/conditions-generales-de-vente', '/conditions-generales-de-vente/'], (_req, res) => {
      res.sendFile(path.resolve(distDir, 'cgv.html'));
    });

    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GALASSY MEUBLE DÉCOR server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
