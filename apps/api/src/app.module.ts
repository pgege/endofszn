import { Module } from '@nestjs/common';
import { HealthModule } from '@endofszn/service-kit';
import { AuthController } from './auth/auth.controller';
import { HandoffService } from './auth/handoff.service';
import { OidcVerifiers } from './auth/oidc-verifiers';
import { ChatRuntimeService } from './chat/chat-runtime.service';
import { GatewayTokenService } from './chat/gateway-token.service';
import { CommerceClient } from './commerce/commerce.client';
import { StorefrontController } from './commerce/storefront.controller';
import { PrismaService } from './prisma/prisma.service';

@Module({
  imports: [HealthModule.register('api', 'api')],
  controllers: [StorefrontController, AuthController],
  providers: [CommerceClient, GatewayTokenService, ChatRuntimeService, PrismaService, OidcVerifiers, HandoffService],
})
export class AppModule {}
