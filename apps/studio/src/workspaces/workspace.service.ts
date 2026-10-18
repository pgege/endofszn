import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { Design, Draft, Session } from '@prisma/client';
import { CommerceClient } from '../access/commerce.client';
import { config } from '../config';
import { WritersService } from '../drafts/writers.service';
import { PreviewChannel } from '../preview/preview-channel.service';
import { PrismaService } from '../prisma/prisma.service';
import { SessionAdmission } from '../scaling/admission';
import { metrics } from '../scaling/metrics';
import { VersionStore } from '../versions/version-store.service';
import { ToolchainService } from './toolchain.service';
import { type Workspace, WorkspaceProvider } from './workspace';

export interface OpenSession {
  id: string;
  draftId: string;
  store: string;
  workspace: Workspace;
}

const TOUCH_EVERY_MS = 30_000;

@Injectable()
export class WorkspaceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkspaceService.name);
  private readonly open = new Map<string, Promise<OpenSession>>();
  private readonly touched = new Map<string, number>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: WorkspaceProvider,
    private readonly versions: VersionStore,
    private readonly toolchain: ToolchainService,
    private readonly commerce: CommerceClient,
    private readonly admission: SessionAdmission,
    private readonly writers: WritersService,
    private readonly channel: PreviewChannel,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.stopIdle().catch(error => this.logger.warn(`Stopping idle sessions failed: ${String(error)}`)), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  forDraft(design: Design, draft: Draft): Promise<OpenSession> {
    let pending = this.open.get(draft.id);
    if (!pending) {
      pending = this.resolve(design, draft).catch(error => {
        this.open.delete(draft.id);
        throw error;
      });
      this.open.set(draft.id, pending);
    }
    return pending;
  }

  async touch(session: OpenSession): Promise<void> {
    const now = Date.now();
    if (now - (this.touched.get(session.id) ?? 0) < TOUCH_EVERY_MS) return;
    this.touched.set(session.id, now);
    await this.prisma.session.update({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
  }

  async discard(draftId: string): Promise<void> {
    this.open.delete(draftId);
    const sessions = await this.prisma.session.findMany({ where: { draftId, status: { in: ['starting', 'ready'] } } });
    await Promise.all(sessions.map(session => this.stopSession(session)));
  }

  async active(store: string): Promise<number> {
    return this.prisma.session.count({ where: { store, status: { in: ['starting', 'ready'] } } });
  }

  async stopIdle(): Promise<void> {
    const idle = await this.prisma.session.findMany({ where: { status: { in: ['starting', 'ready'] }, lastUsedAt: { lt: new Date(Date.now() - config.sessionIdleMs) } } });
    await Promise.all(idle.map(session => this.stopSession(session)));
  }

  async has(draftId: string): Promise<boolean> {
    return (await this.prisma.session.count({ where: { draftId, status: 'ready', provider: this.provider.name } })) > 0;
  }

  private resolve(design: Design, draft: Draft): Promise<OpenSession> {
    return this.writers.lock(
      `studio:session:${draft.id}`,
      async () => {
        const existing = await this.prisma.session.findFirst({ where: { draftId: draft.id, status: 'ready', provider: this.provider.name }, orderBy: { startedAt: 'desc' } });
        if (existing) {
          const workspace = this.provider.attach(existing.externalId);
          if (await workspace.alive()) return { id: existing.id, draftId: draft.id, store: design.store, workspace };
          await this.markStopped(existing.id);
        }
        return this.start(design, draft);
      },
      config.sessionWaitMs + 5 * 60_000,
    );
  }

  private async start(design: Design, draft: Draft): Promise<OpenSession> {
    await this.makeRoom(design.store);
    await this.admission.admit('sandbox', design.id);
    const record = await this.prisma.session.create({ data: { draftId: draft.id, store: design.store, provider: this.provider.name, externalId: '' } });
    let workspace: Workspace | undefined;
    try {
      const started = Date.now();
      workspace = await this.provider.start(`studio-${design.store}`);
      await this.prisma.session.update({ where: { id: record.id }, data: { externalId: workspace.id } });
      const [files, tree, env] = await Promise.all([
        this.versions.files(design.store, draft.tree),
        this.versions.tree(design.store, draft.tree),
        this.commerce.sessionEnv(design.store, design.id).catch(error => {
          this.logger.warn(`No store settings for the session: ${String(error)}`);
          return '';
        }),
      ]);
      await workspace.write([
        ...[...files].map(([file, bytes]) => ({ path: file, bytes })),
        ...(await this.toolchain.files()),
        { path: '.studio/state/known.json', bytes: Buffer.from(JSON.stringify({ tree: draft.tree, files: tree })) },
        { path: '.studio/state/env.sh', bytes: Buffer.from(`${env}\nNODE_OPTIONS="--max-old-space-size=${config.buildMemoryMb}"\n`) },
      ]);
      const source = await this.toolchain.install(workspace, files.get('package-lock.json') ?? null);
      await this.toolchain.startDaemons(workspace);
      await this.prisma.session.update({ where: { id: record.id }, data: { status: 'ready', lastUsedAt: new Date() } });
      metrics.stage('session-start', Date.now() - started);
      await this.channel.publishSession(design.id, 'ready').catch(() => undefined);
      this.logger.log(`Started a ${this.provider.name} session for design ${design.id} in ${Date.now() - started} ms (packages from ${source})`);
      return { id: record.id, draftId: draft.id, store: design.store, workspace };
    } catch (error) {
      await workspace?.stop();
      await this.markStopped(record.id);
      throw error;
    }
  }

  private async makeRoom(store: string): Promise<void> {
    const active = await this.prisma.session.findMany({ where: { store, status: { in: ['starting', 'ready'] } }, orderBy: { lastUsedAt: 'asc' } });
    for (const session of active.slice(0, Math.max(0, active.length - config.sessionsPerStore + 1))) await this.stopSession(session);
  }

  private async stopSession(session: Session): Promise<void> {
    this.open.delete(session.draftId);
    this.touched.delete(session.id);
    if (session.externalId && session.provider === this.provider.name) await this.provider.attach(session.externalId).stop();
    await this.markStopped(session.id);
  }

  private async markStopped(id: string): Promise<void> {
    await this.prisma.session.update({ where: { id }, data: { status: 'stopped', stoppedAt: new Date() } });
  }
}
