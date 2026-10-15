import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { ChatRuntimeService } from './chat/chat-runtime.service';
import { JsonLogger, logLine, requestLog, STRUCTURED_LOGS } from './logging';

async function bootstrap() {
  process.on('unhandledRejection', reason => logLine('error', { context: 'process', message: `Unhandled rejection (kept process alive): ${String(reason)}` }));

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    ...(STRUCTURED_LOGS ? { logger: new JsonLogger() } : {}),
  });
  app.set('trust proxy', Number(process.env.API_TRUST_PROXY_HOPS ?? 1));
  app.use(requestLog);
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '10mb' });
  app.useBodyParser('urlencoded', { limit: '10mb', extended: true });

  const corsOrigins = process.env.API_CORS_ORIGINS?.split(',').map(origin => origin.trim()).filter(Boolean);
  app.enableCors({
    origin: corsOrigins?.length ? corsOrigins : process.env.NODE_ENV !== 'production',
    credentials: true,
  });

  app.use(app.get(ChatRuntimeService).expressHandler());
  app.enableShutdownHooks();

  const port = Number(process.env.API_PORT ?? 3100);
  await app.listen(port, process.env.API_HOST ?? '0.0.0.0');
  logLine('info', { context: 'bootstrap', message: `api listening on http://localhost:${port}` });
}

bootstrap();
