import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { JsonLogger, logLine, requestLog, STRUCTURED_LOGS } from './logging';
import { RecipeLibrary } from './recipes/recipe-library';

async function bootstrap() {
  process.on('unhandledRejection', reason => logLine('error', { context: 'process', message: `Unhandled rejection (kept process alive): ${String(reason)}` }));

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    ...(STRUCTURED_LOGS ? { logger: new JsonLogger() } : {}),
  });
  app.set('trust proxy', Number(process.env.SKILLS_TRUST_PROXY_HOPS ?? 1));
  app.use(requestLog);
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();

  const port = Number(process.env.SKILLS_PORT ?? 3103);
  await app.listen(port, process.env.SKILLS_HOST ?? '0.0.0.0');
  logLine('info', { context: 'bootstrap', message: `skills listening on http://localhost:${port} with ${app.get(RecipeLibrary).recipes.length} recipes` });
}

bootstrap();
