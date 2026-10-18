import { HealthModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { CommerceClient } from './access/commerce.client';
import { config } from './config';
import { DesignService } from './designs/design.service';
import { DraftService } from './drafts/draft.service';
import { WritersService } from './drafts/writers.service';
import { EditorService } from './editor/editor.service';
import { InternalController } from './internal/internal.controller';
import { PreviewService } from './preview/preview.service';
import { PrismaService } from './prisma/prisma.service';
import { LocalStorage, S3Storage, Storage } from './storage/storage';
import { TemplateService } from './templates/template.service';
import { VersionStore } from './versions/version-store.service';
import { CodeInterpreterProvider } from './workspaces/code-interpreter.provider';
import { DockerProvider } from './workspaces/docker.provider';
import { ToolchainService } from './workspaces/toolchain.service';
import { WorkspaceProvider } from './workspaces/workspace';
import { WorkspaceService } from './workspaces/workspace.service';

@Module({
  imports: [HealthModule.register('studio')],
  controllers: [InternalController],
  providers: [
    PrismaService,
    { provide: Storage, useFactory: () => (config.storage === 's3' ? new S3Storage(config.bucket, config.region) : new LocalStorage(config.storageDir)) },
    { provide: WorkspaceProvider, useFactory: () => (config.workspaces === 'agentcore' ? new CodeInterpreterProvider() : new DockerProvider()) },
    VersionStore,
    ToolchainService,
    WorkspaceService,
    WritersService,
    DesignService,
    PreviewService,
    DraftService,
    EditorService,
    CommerceClient,
    TemplateService,
  ],
})
export class AppModule {}
