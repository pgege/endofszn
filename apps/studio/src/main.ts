import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { config } from './engine/config';
import { JsonLogger, logLine, requestLog, STRUCTURED_LOGS } from './engine/logging';

async function bootstrap() {
  process.on('unhandledRejection', reason => logLine('error', { context: 'process', message: `Unhandled rejection (kept process alive): ${String(reason)}` }));

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    ...(STRUCTURED_LOGS ? { logger: new JsonLogger() } : {}),
  });
  app.set('trust proxy', Number(process.env.STUDIO_TRUST_PROXY_HOPS ?? 1));
  app.use(requestLog);
  app.useBodyParser('json', { limit: '25mb' });
  app.enableShutdownHooks();

  await app.listen(config.port, config.host);
  logLine('info', { context: 'bootstrap', message: `studio listening on http://localhost:${config.port}` });
}

bootstrap();
