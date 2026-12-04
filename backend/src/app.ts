// 010 — must be registered before any schema is compiled (global Mongoose plugin).
import './shared/rbac/scope-plugin';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { errorHandler } from './middleware/errorHandler';
import { globalRateLimit } from './middleware/globalRateLimit';
import { allowedOrigins } from './shared/http/allowed-origins';
import apiRouter from './routes';
import authRouter from './modules/auth/routes';
import juviAppRouter from './modules/juvi-app/routes';
import { publicVerifyHallTicketCtrl } from './modules/academics/exam-workflow-controller';
import { juviStartupProblems } from './modules/juvi-app/startup-guard';

// Register workflow definitions
import './shared/workflow/definitions';
import './modules/admissions/workflow.handlers';

const app = express();

// IP-keyed rate limiters read req.ip; behind nginx that is the proxy unless the hops are trusted.
// Unset keeps the old behaviour (trust none).
app.set('trust proxy', process.env.TRUST_PROXY_HOPS ? Number(process.env.TRUST_PROXY_HOPS) : false);

app.use(helmet());

// CORS: support multiple allowed origins via comma-separated ALLOWED_ORIGINS env var.
// Shared with the public account-deletion route, which applies the same list as its own CSRF
// check (011 Story 3 AC8) — see `shared/http/allowed-origins.ts`.
app.use(cors({
  origin(origin, callback) {
    // Allow requests with no origin (curl, server-to-server, mobile apps)
    if (!origin) return callback(null, true);
    if (allowedOrigins().includes(origin)) return callback(null, true);
    callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
}));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
// Capture rawBody alongside parsed JSON so webhook HMAC verification can
// hash the exact byte sequence the sender signed. ~10MB overhead cap per
// request; same as the JSON limit so no new memory ceiling introduced.
app.use(express.json({
  limit: '10mb',
  verify: (req, _res, buf) => {
    (req as unknown as { rawBody?: Buffer }).rawBody = buf;
  },
}));

// JWT secret validation in production
if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev-secret')) {
  console.error('FATAL: JWT_SECRET must be set to a secure value in production');
  process.exit(1);
}

// Payment webhook secret validation in production — webhooks are rejected
// without it, so this fails loudly at startup rather than silently breaking
// real payment flows.
if (process.env.NODE_ENV === 'production' && !process.env.PAYMENT_WEBHOOK_SECRET) {
  console.error('FATAL: PAYMENT_WEBHOOK_SECRET must be set in production');
  process.exit(1);
}

// Juvi credential-export key: temporary passwords are encrypted at rest with it (spec §9).
for (const problem of juviStartupProblems(process.env)) {
  console.error(`FATAL: ${problem}`);
  process.exit(1);
}

// Global rate limit: 100 requests per minute per IP, except notification receipts (own limiter).
// E2E_TESTING bypass keeps the Playwright suite (and other automated
// load) from tripping the limit. Production NEVER sets this.
const isE2ETesting = process.env.E2E_TESTING === '1' || process.env.E2E_TESTING === 'true';
const isDev = process.env.NODE_ENV === 'development';
if (!isE2ETesting) {
  app.use(globalRateLimit(isDev ? 1000 : 100));
  // Stricter rate limit on login in production.
  app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60_000, max: isDev ? 1000 : 10, message: { error: 'Too many login attempts. Try again in 15 minutes.' } }));
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok', version: '2.0.0' }));
app.get(
  '/api/public/hall-tickets/verify/:token',
  rateLimit({ windowMs: 60_000, max: isDev || isE2ETesting ? 1000 : 30, message: { error: 'Too many verification attempts' } }),
  publicVerifyHallTicketCtrl,
);
app.use('/api/auth', authRouter);
app.use('/api/juvi-app', juviAppRouter);   // mobile API: own auth + own error envelope
app.use('/api', apiRouter);
app.use(errorHandler);

export default app;
