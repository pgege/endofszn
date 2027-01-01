import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { JsonLogger, logLine, requestLog, STRUCTURED_LOGS } from './logging';
import { CommerceClient } from './commerce.client';
import { ComputersService } from './computers.service';
import { DesignsService } from './designs/designs.service';
import { designsGit } from './designs/git-http';
import { computerTasks, TASKS_PREFIX } from './tasks/tasks-http';
import { TasksService } from './tasks/tasks.service';

async function bootstrap() {
  process.on('unhandledRejection', reason => logLine('error', { context: 'process', message: `Unhandled rejection (kept process alive): ${String(reason)}` }));

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    ...(STRUCTURED_LOGS ? { logger: new JsonLogger() } : {}),
  });
  app.set('trust proxy', Number(process.env.WORKSPACE_TRUST_PROXY_HOPS ?? 1));
  app.use(requestLog);
  // Git's own protocol, before any body parsing.
  app.use(designsGit(app.get(DesignsService), app.get(ComputersService), app.get(CommerceClient), app.get(TasksService)));
  // `tasks` from computers (it reads its own body).
  app.use(TASKS_PREFIX, computerTasks(app.get(ComputersService)));
  // Design previews (and locally the live sites), before body parsing: previews' Shop API calls are passed on as they are.
  app.use(app.get(DesignsService).storefronts.handler());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableShutdownHooks();

  const port = Number(process.env.WORKSPACE_PORT ?? 3106);
  await app.listen(port, process.env.WORKSPACE_HOST ?? '0.0.0.0');
  logLine('info', { context: 'bootstrap', message: `workspace listening on http://localhost:${port}` });
  const edge = app.get(DesignsService).storefronts.localEdgeServer();
  const edgePort = Number(process.env.STOREFRONT_LOCAL_EDGE_PORT ?? 0);
  if (edge) {
    edge.on('error', error => logLine('warn', { context: 'bootstrap', message: `The local edge couldn't listen on ${edgePort}: ${error.message}` }));
    edge.listen(edgePort, process.env.WORKSPACE_HOST ?? '0.0.0.0', () => logLine('info', { context: 'bootstrap', message: `live sites on http://<store>.localhost:${edgePort}` }));
    process.once('SIGTERM', () => edge.close());
  }
}

bootstrap();
