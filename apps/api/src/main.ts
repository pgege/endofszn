import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { ChatRuntimeService } from './chat/chat-runtime.service';

async function bootstrap() {
  process.on('unhandledRejection', reason => console.error('Unhandled rejection (kept process alive):', reason));

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.set('trust proxy', Number(process.env.API_TRUST_PROXY_HOPS ?? 1));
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
  console.log(`api listening on http://localhost:${port}`);
}

bootstrap();
