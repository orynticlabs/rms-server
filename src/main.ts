import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module.js';
import { EnvelopeExceptionFilter } from './common/envelope/envelope-exception.filter.js';
import { EnvelopeInterceptor } from './common/envelope/envelope.interceptor.js';
import { AuthPrismaService } from './prisma/auth-prisma.service.js';
import { RedisService } from './redis/redis.service.js';

try {
  process.loadEnvFile('.env');
} catch {
  // .env is optional in environments where vars are already set (e.g. CI, production).
}

// Plain ANSI codes, no dependency — this process's only output besides Nest's own logger.
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const ORANGE = '\x1b[38;5;202m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const GREY = '\x1b[90m';

const RMS_WORDMARK = [
  '  ██████╗ ███╗   ███╗ ███████╗',
  '  ██╔══██╗████╗ ████║ ██╔════╝',
  '  ██████╔╝██╔████╔██║ ███████╗',
  '  ██╔══██╗██║╚██╔╝██║ ╚════██║',
  '  ██║  ██║██║ ╚═╝ ██║ ███████║',
  '  ╚═╝  ╚═╝╚═╝     ╚═╝ ╚══════╝',
];

async function checkPostgres(app: import('@nestjs/common').INestApplication): Promise<boolean> {
  try {
    await app.get(AuthPrismaService).$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

async function checkRedis(app: import('@nestjs/common').INestApplication): Promise<boolean> {
  const client = app.get(RedisService).getClient();
  if (!client) return false;
  try {
    await client.ping();
    return true;
  } catch {
    return false;
  }
}

function statusLine(label: string, ok: boolean): string {
  const dot = ok ? `${GREEN}●${RESET}` : `${RED}●${RESET}`;
  const text = ok ? `${GREEN}connected${RESET}` : `${RED}unreachable${RESET}`;
  return `  ${dot} ${label.padEnd(18, ' ')} ${text}`;
}

async function printBanner(app: import('@nestjs/common').INestApplication, port: number | string) {
  const [postgres, redis] = await Promise.all([checkPostgres(app), checkRedis(app)]);

  const lines = [
    '',
    ...RMS_WORDMARK.map((l) => `${ORANGE}${BOLD}${l}${RESET}`),
    `  ${GREY}Restaurant & Café OS — backend API${RESET}`,
    '',
    statusLine('Postgres (auth)', postgres),
    statusLine('Redis', redis),
    '',
    `  ${BOLD}➜${RESET}  Listening on  ${ORANGE}${BOLD}http://localhost:${port}${RESET}`,
    `  ${DIM}Health check: http://localhost:${port}/health${RESET}`,
    '',
  ];
  // eslint-disable-next-line no-console
  console.log(lines.join('\n'));
}

// Nest's own logger only prints once, at bootstrap (module init + route registration) — nothing
// shows up here afterward no matter how many requests come in, which reads as "stuck" even
// though the server is fine. This is the terminal's only per-request visibility.
function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = performance.now();
  res.on('finish', () => {
    const ms = Math.round(performance.now() - start);
    const statusColor = res.statusCode >= 500 ? RED : res.statusCode >= 400 ? YELLOW : GREEN;
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    console.log(`  ${DIM}${time}${RESET} ${req.method.padEnd(6)} ${req.originalUrl}  ${statusColor}${res.statusCode}${RESET} ${DIM}${ms}ms${RESET}`);
  });
  next();
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(cookieParser());
  app.use(requestLogger);
  // The web admin (:3002) and Electron's BrowserWindow (also loading :3002) both present that
  // same origin when calling this service directly — no Electron-specific CORS case exists.
  // `credentials: true` is for forward-compat; today's cross-origin calls use Bearer auth, not
  // cookies, so it isn't load-bearing yet.
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:3002', credentials: true });
  app.useGlobalInterceptors(new EnvelopeInterceptor());
  app.useGlobalFilters(new EnvelopeExceptionFilter());
  const port = process.env.PORT ?? 3010;
  await app.listen(port);
  await printBanner(app, port);
}
await bootstrap();
