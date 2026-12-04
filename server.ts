import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getDb } from './server/db/connection.ts';
import { runMigrations } from './server/db/migrate.ts';
import { runBootstrapSeed } from './server/db/seed.ts';
import { processMaturedInvestments } from './server/lib/investmentReturns.ts';
import { attachSessionUser, requireCsrf } from './server/middleware/auth.ts';
import { publicRouter } from './server/routes/public.ts';
import { authRouter } from './server/routes/auth.ts';
import { investorRouter } from './server/routes/investor.ts';
import { adminRouter } from './server/routes/admin.ts';

async function bootstrapServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  // Run migrations and bootstrap seed without blocking initial HTTP port binding.
  // All database-backed /api/* routes await dbReady before executing.
  let dbReadyError: Error | null = null;
  const dbReady = (async () => {
    await runMigrations();
    await runBootstrapSeed();
    await processMaturedInvestments(getDb()).catch((err) => {
      console.error('[RICHMOND-INV] Initial investment maturity sweep warning:', err);
    });
    const maturityTimer = setInterval(() => {
      processMaturedInvestments(getDb()).catch((err) => {
        console.error('[RICHMOND-INV] Periodic investment maturity sweep warning:', err);
      });
    }, 60_000);
    if (typeof maturityTimer.unref === 'function') {
      maturityTimer.unref();
    }
  })().catch((err) => {
    dbReadyError = err instanceof Error ? err : new Error(String(err));
    console.error('Database initialization failed:', err);
    throw err;
  });

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://translate.google.com',
                'https://translate.googleapis.com',
                'https://translate-pa.googleapis.com',
              ],
              styleSrc: [
                "'self'",
                "'unsafe-inline'",
                'https://fonts.googleapis.com',
                'https://www.gstatic.com',
                'https://translate.googleapis.com',
              ],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: [
                "'self'",
                'data:',
                'blob:',
                'https://www.gstatic.com',
                'https://www.google.com',
                'https://translate.googleapis.com',
                'https://translate.google.com',
              ],
              connectSrc: [
                "'self'",
                'https://translate.googleapis.com',
                'https://translate-pa.googleapis.com',
              ],
              frameSrc: ["'self'", 'blob:', 'https://translate.google.com'],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              formAction: ["'self'"],
              frameAncestors: ["'self'"],
            },
          }
        : false,
      frameguard: isProd ? { action: 'sameorigin' } : false,
      hsts: isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginOpenerPolicy: isProd ? { policy: 'same-origin' } : false,
      crossOriginResourcePolicy: isProd ? { policy: 'same-origin' } : false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    next();
  });

  // Strict CORS restriction in production when separate static frontend origin is configured
  const allowedOrigins = new Set(
    [process.env.CORS_ORIGIN, process.env.APP_URL]
      .filter(Boolean)
      .map((v) => String(v).trim().replace(/\/+$/, ''))
  );
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (!isProd || allowedOrigins.has(origin.replace(/\/+$/, '')))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  app.use(express.json({ limit: '16mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());

  // Fast health probe responds immediately while migrations finish on cold start
  app.get('/api/health', (_req, res) => {
    if (dbReadyError) {
      res.status(503).json({ ok: false, service: 'RICHMOND-INV', error: 'Database initialization failed.' });
      return;
    }
    res.json({ ok: true, service: 'RICHMOND-INV' });
  });

  // Ensure DB migrations & bootstrap seed finish before handling any other /api request
  app.use('/api', async (_req, _res, next) => {
    try {
      await dbReady;
      next();
    } catch (err) {
      next(err);
    }
  });

  app.use('/api', attachSessionUser);

  // Prevent browsers and proxies from caching sensitive authenticated API responses
  app.use(['/api/auth', '/api/investor', '/api/admin'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  const loginRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
  });

  const sensitiveAuthRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many account security requests. Please try again later.' },
  });

  const contactRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many inquiries submitted. Please try again later.' },
  });

  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 80,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Please try again later.' },
  });

  const apiRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.use('/api', apiRateLimiter);
  app.use('/api/auth', authRateLimiter);
  app.use('/api/auth/login', loginRateLimiter);
  app.use('/api/auth/admin-login', loginRateLimiter);
  app.use('/api/auth/register', sensitiveAuthRateLimiter);
  app.use('/api/auth/forgot-password', sensitiveAuthRateLimiter);
  app.use('/api/auth/reset-password', sensitiveAuthRateLimiter);
  app.use('/api/public/contact', contactRateLimiter);
  app.use('/api', requireCsrf);

  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/investor', investorRouter);
  app.use('/api/admin', adminRouter);

  // Unknown /api route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Production error handler (never leaks stack traces in production)
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (
      err?.message?.includes('Unsupported file') ||
      err?.message?.includes('does not match a permitted')
    ) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err?.code === 'LIMIT_FILE_SIZE' || err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Uploaded documents exceed the maximum size limit. Please upload smaller images or PDFs.' });
      return;
    }
    if (err?.name === 'MulterError') {
      res.status(400).json({ error: err.message || 'File upload failed. Please check your selected files.' });
      return;
    }
    console.error('Server Error:', err);
    res.status(500).json({
      error: isProd ? 'An unexpected institutional service error occurred.' : err?.message || 'Internal server error',
    });
  });

  const httpServer = http.createServer(app);
  const distDir = path.resolve(process.cwd(), 'dist');
  const serveStatic = process.env.SERVE_STATIC !== 'false';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // In Vite 8 middlewareMode with hmr: false / ws: false, @vite/client still attempts
    // a WebSocket connection to port 24678 and throws an unhandled rejection.
    // Serve @vite/client with its exports intact (updateStyle/createHotContext/etc.)
    // while skipping the disabled WebSocket connection.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* WebSocket HMR connection disabled */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else if (serveStatic && fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const argPortIndex = process.argv.findIndex((a) => a === '--port' || a.startsWith('--port='));
  let cliPort: string | undefined;
  if (argPortIndex !== -1) {
    const arg = process.argv[argPortIndex];
    cliPort = arg.includes('=') ? arg.split('=')[1] : process.argv[argPortIndex + 1];
  }
  const argHostIndex = process.argv.findIndex((a) => a === '--host' || a.startsWith('--host='));
  let cliHost: string | undefined;
  if (argHostIndex !== -1) {
    const arg = process.argv[argHostIndex];
    cliHost = arg.includes('=') ? arg.split('=')[1] : process.argv[argHostIndex + 1];
  }

  const rawPort =
    cliPort ||
    (!isProd && process.env.NGINX_PORT && process.env.PORT === process.env.NGINX_PORT
      ? process.env.DEFAULT_APP_PORT || '3000'
      : process.env.PORT);
  const host = cliHost || '0.0.0.0';
  const numericPort = rawPort ? Number(rawPort) : 3000;
  if (rawPort && Number.isNaN(numericPort)) {
    httpServer.listen(rawPort, () => {
      console.log(`RICHMOND-INV server running on socket ${rawPort} (${isProd ? 'production' : 'development'})`);
    });
  } else {
    const port = Number.isNaN(numericPort) ? 3000 : numericPort;
    httpServer.listen(port, host, () => {
      console.log(`RICHMOND-INV server running on port ${port} (${isProd ? 'production' : 'development'})`);
    });
  }
}

bootstrapServer().catch((err) => {
  console.error('Failed to start RICHMOND-INV server:', err);
  process.exit(1);
});
