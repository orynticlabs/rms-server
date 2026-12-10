import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { EnvelopeExceptionFilter } from './common/envelope/envelope-exception.filter.js';
import { EnvelopeInterceptor } from './common/envelope/envelope.interceptor.js';

try {
  process.loadEnvFile('.env');
} catch {
  // .env is optional in environments where vars are already set (e.g. CI, production).
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(cookieParser());
  // The web admin (:3002) and Electron's BrowserWindow (also loading :3002) both present that
  // same origin when calling this service directly — no Electron-specific CORS case exists.
  // `credentials: true` is for forward-compat; today's cross-origin calls use Bearer auth, not
  // cookies, so it isn't load-bearing yet.
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? 'http://localhost:3002', credentials: true });
  app.useGlobalInterceptors(new EnvelopeInterceptor());
  app.useGlobalFilters(new EnvelopeExceptionFilter());
  await app.listen(process.env.PORT ?? 3010);
}
await bootstrap();
