import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { JsonLogger, logLine, requestLog, STRUCTURED_LOGS } from './logging';

async function bootstrap() {
  process.on('unhandledRejection', reason => logLine('error', { context: 'process', message: `Unhandled rejection (kept process alive): ${String(reason)}` }));

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    ...(STRUCTURED_LOGS ? { logger: new JsonLogger() } : {}),
  });
  app.set('trust proxy', Number(process.env.REVIEW_TRUST_PROXY_HOPS ?? 1));
  app.use(requestLog);
  app.useBodyParser('json', { limit: '256kb' });
  app.enableShutdownHooks();

  const port = Number(process.env.REVIEW_PORT ?? 3104);
  await app.listen(port, process.env.REVIEW_HOST ?? '0.0.0.0');
  logLine('info', { context: 'bootstrap', message: `review listening on http://localhost:${port}` });
}

bootstrap();
