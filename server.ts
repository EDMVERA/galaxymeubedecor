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
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(ROOT_DIR, 'dist'));

  // Enforce HTTPS behind reverse proxies (excluding local dev loopback) and apply standard security headers
  app.use((req, res, next) => {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const hostname = rawHost.split(':')[0].toLowerCase();
    const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';

    if (forwardedProto === 'http' && !isLoopback && /^[a-zA-Z0-9.:-]+$/.test(rawHost)) {
      res.redirect(301, `https://${rawHost}${req.originalUrl}`);
      return;
    }

    const isHttps = req.secure || forwardedProto === 'https';
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const isAdminRoute = req.path === '/admin' || req.path === '/admin/' || req.path === '/admin.html' || req.path.startsWith('/api');
    const frameAncestors = isAdminRoute
      ? "'none'"
      : (isProd ? "'self'" : "'self' https://aistudio.google.com https://*.aistudio.google.com https://*.googleusercontent.com");

    if (isAdminRoute) {
      res.setHeader('X-Frame-Options', 'DENY');
      if (req.path.startsWith('/admin')) {
        res.setHeader('Cache-Control', 'no-store');
      }
    } else if (isProd) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }

    if (!req.path.startsWith('/api')) {
      const cspParts = [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' data: blob:",
        "connect-src 'self' https://cdn.jsdelivr.net",
        "frame-src https://www.google.com https://maps.google.com",
        `frame-ancestors ${frameAncestors}`,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ];
      if (isHttps) cspParts.push('upgrade-insecure-requests');
      res.setHeader('Content-Security-Policy', cspParts.join('; '));
    }

    next();
  });

  attachApiRoutes(app);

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
