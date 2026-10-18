import { HealthModule, LiveEventsModule } from '@endofszn/service-kit';
import { Module } from '@nestjs/common';
import { CommerceAccess } from './access/commerce-access';
import { CommerceClient } from './access/commerce.client';
import { BrowserCommands } from './browser/browser-commands';
import { BrowserSessions } from './browser/browser-sessions.service';
import { CheckController } from './browser/check.controller';
import { PageInspector } from './browser/page-inspector';
import { AgentCoreBrowserProvider, BrowserProvider, LocalChromiumProvider } from './browser/providers';
import { ReviewMcpService } from './browser/review-mcp.service';
import { ReviewController } from './browser/review.controller';
import { QualityGate } from './checks/quality-gate';
import { VersionChecks } from './checks/version-checks.service';
import { config } from './config';
import { DesignService } from './designs/design.service';
import { DraftService } from './drafts/draft.service';
import { WritersService } from './drafts/writers.service';
import { EditorService } from './editor/editor.service';
import { InternalController } from './internal/internal.controller';
import { PreviewChannel } from './preview/preview-channel.service';
import { PreviewController } from './preview/preview.controller';
import { PreviewService } from './preview/preview.service';
import { PreviewTokens } from './preview/preview-tokens';
import { VendorService } from './preview/vendor.service';
import { PrismaService } from './prisma/prisma.service';
import { LocalStorage, S3Storage, Storage } from './storage/storage';
import { TemplateService } from './templates/template.service';
import { StudioCommands } from './terminal/studio-commands';
import { TerminalMcpService } from './terminal/terminal-mcp.service';
import { TerminalController } from './terminal/terminal.controller';
import { TerminalService } from './terminal/terminal.service';
import { VersionStore } from './versions/version-store.service';
import { CodeInterpreterProvider } from './workspaces/code-interpreter.provider';
import { DockerProvider } from './workspaces/docker.provider';
import { ToolchainService } from './workspaces/toolchain.service';
import { WorkspaceProvider } from './workspaces/workspace';
import { WorkspaceService } from './workspaces/workspace.service';

@Module({
  imports: [HealthModule.register('studio'), LiveEventsModule.forRoot({ service: 'studio', redis: config.redis })],
  controllers: [InternalController, PreviewController, TerminalController, CheckController, ReviewController],
  providers: [
    PrismaService,
    { provide: BrowserProvider, useFactory: () => (config.browsers === 'agentcore' ? new AgentCoreBrowserProvider() : new LocalChromiumProvider()) },
    BrowserSessions,
    PageInspector,
    BrowserCommands,
    ReviewMcpService,
    VersionChecks,
    QualityGate,
    CommerceAccess,
    StudioCommands,
    TerminalService,
    TerminalMcpService,
    { provide: Storage, useFactory: () => (config.storage === 's3' ? new S3Storage(config.bucket, config.region) : new LocalStorage(config.storageDir)) },
    { provide: WorkspaceProvider, useFactory: () => (config.workspaces === 'agentcore' ? new CodeInterpreterProvider() : new DockerProvider()) },
    VersionStore,
    ToolchainService,
    CommerceClient,
    WorkspaceService,
    WritersService,
    DesignService,
    PreviewTokens,
    PreviewChannel,
    VendorService,
    PreviewService,
    DraftService,
    EditorService,
    TemplateService,
  ],
})
export class AppModule {}
