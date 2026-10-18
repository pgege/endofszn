import {
  actorSchema,
  blobsRequestSchema,
  createDesignRequestSchema,
  deployRequestSchema,
  type Deployment as DeploymentView,
  formatRequestSchema,
  type Design,
  type FileTree,
  kitUpgradeRequestSchema,
  type PreviewLink,
  previewContentRequestSchema,
  previewLinkRequestSchema,
  rerenderRequestSchema,
  restoreRequestSchema,
  rollBackRequestSchema,
  type Routing,
  runEndedRequestSchema,
  setLiveRequestSchema,
  saveFilesRequestSchema,
  type SaveFilesResponse,
  type TemplateRelease,
  type Version,
} from '@endofszn/studio-contract';
import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Res, UseFilters, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { BrowserSessions } from '../browser/browser-sessions.service';
import { VersionChecks } from '../checks/version-checks.service';
import { DeploymentService } from '../deployments/deployment.service';
import { RerenderService } from '../deployments/rerender.service';
import { RoutingService } from '../deployments/routing.service';
import { DesignService } from '../designs/design.service';
import { DraftService } from '../drafts/draft.service';
import { EditorService } from '../editor/editor.service';
import { PreviewChannel } from '../preview/preview-channel.service';
import { PreviewTokens } from '../preview/preview-tokens';
import { StudioQueue } from '../queue/studio-queue';
import { TemplateService } from '../templates/template.service';
import { VersionStore } from '../versions/version-store.service';
import { WorkspaceService } from '../workspaces/workspace.service';
import { shellQuote } from '../workspaces/workspace';
import { InternalKeyGuard, parse, StoreCode } from './internal-key.guard';
import { StudioErrorsFilter } from './studio-errors.filter';

const updateSchema = z.object({ name: z.string().min(1).max(80).optional(), status: z.enum(['active', 'archived']).optional() });
const commandSchema = z.object({ actor: actorSchema, command: z.string().min(1).max(20_000), timeoutMs: z.number().int().positive().max(14 * 60_000).optional() });

function manifestOf(files: Map<string, Buffer>): { templateVersion: string; kitVersion: string } {
  const manifest = JSON.parse(files.get('.studio/manifest.json')?.toString('utf8') ?? '{}') as { templateVersion?: string };
  const pkg = JSON.parse(files.get('package.json')?.toString('utf8') ?? '{}') as { dependencies?: Record<string, string> };
  return { templateVersion: manifest.templateVersion ?? '0.0.0', kitVersion: pkg.dependencies?.['@endofszn/storefront-kit'] ?? '0.0.0' };
}

@Controller('internal/studio')
@UseGuards(InternalKeyGuard)
@UseFilters(StudioErrorsFilter)
export class InternalController {
  constructor(
    private readonly designs: DesignService,
    private readonly drafts: DraftService,
    private readonly editor: EditorService,
    private readonly versions: VersionStore,
    private readonly templates: TemplateService,
    private readonly tokens: PreviewTokens,
    private readonly channel: PreviewChannel,
    private readonly checks: VersionChecks,
    private readonly workspaces: WorkspaceService,
    private readonly browsers: BrowserSessions,
    private readonly queue: StudioQueue,
    private readonly deployments: DeploymentService,
    private readonly routing: RoutingService,
    private readonly rerenders: RerenderService,
  ) {}

  @Post('designs/:id/deployments')
  async deploy(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown): Promise<DeploymentView> {
    const input = parse(deployRequestSchema, body);
    const row = await this.deployments.deploy(id, store, input.version, input.actor);
    return this.deployments.view(row, await this.routing.liveId(store));
  }

  @Get('deployments')
  async deploymentList(@StoreCode() store: string, @Query('design') design?: string, @Query('take') take?: string): Promise<DeploymentView[]> {
    const [rows, liveId] = await Promise.all([this.deployments.list(store, design || undefined, take ? Number(take) : 20), this.routing.liveId(store)]);
    return rows.map(row => this.deployments.view(row, liveId));
  }

  @Get('deployments/:id')
  async deployment(@StoreCode() store: string, @Param('id') id: string): Promise<DeploymentView | null> {
    const row = await this.deployments.row(store, id);
    return row ? this.deployments.view(row, await this.routing.liveId(store)) : null;
  }

  @Get('routing')
  routingView(@StoreCode() store: string): Promise<Routing> {
    return this.routing.view(store);
  }

  @Post('routing/live')
  setLive(@StoreCode() store: string, @Body() body: unknown): Promise<Routing> {
    const input = parse(setLiveRequestSchema, body);
    return this.routing.setLive(store, input.deployment, input.actor);
  }

  @Post('routing/roll-back')
  rollBack(@StoreCode() store: string, @Body() body: unknown): Promise<Routing> {
    return this.routing.rollBack(store, parse(rollBackRequestSchema, body).actor);
  }

  @Post('routing/sync')
  async syncRouting(@StoreCode() store: string) {
    await this.routing.sync(store);
    return { ok: true };
  }

  @Post('rerender')
  rerender(@StoreCode() store: string, @Body() body: unknown) {
    return this.rerenders.request(store, parse(rerenderRequestSchema, body));
  }

  @Get('designs')
  list(@StoreCode() store: string, @Query('archived') archived?: string): Promise<Design[]> {
    return this.designs.list(store, archived === 'true');
  }

  @Post('designs')
  async create(@StoreCode() store: string, @Body() body: unknown): Promise<Design> {
    const input = parse(createDesignRequestSchema, body);
    if (input.store !== store) throw new BadRequestException('The design must be created in the store named by x-studio-store');
    let files: Map<string, Buffer>;
    let message: string;
    if (input.from.kind === 'files') {
      files = new Map(
        Object.entries(input.from.files)
          .filter(([file]) => !/^\.studio\/(toolchain|state|cache)\//.test(file) && !file.split('/').includes('node_modules'))
          .map(([file, text]) => [file, Buffer.from(text, 'utf8')]),
      );
      message = 'Created from files';
    } else if (input.from.kind === 'copy') {
      const { design, draft } = await this.designs.get(input.from.designId, store);
      files = await this.versions.files(store, draft.tree);
      message = `Copied from ${design.name}`;
    } else {
      return this.templates.create({ store, name: input.name, actor: input.actor, brand: input.from.brand });
    }
    return this.designs.create({ store, name: input.name, actor: input.actor, files, ...manifestOf(files), message });
  }

  @Get('template')
  template(): Promise<TemplateRelease> {
    return this.templates.latest();
  }

  @Post('kit-upgrades')
  async kitUpgrades(@Body() body: unknown) {
    const input = parse(kitUpgradeRequestSchema, body);
    return { results: await this.templates.upgradeStores(input.version, input.stores, input.designs) };
  }

  @Post('kit-upgrades/nightly')
  async nightlyKitUpgrades() {
    return { stores: await this.templates.queueNightlyUpgrades() };
  }

  @Get('queues')
  queues() {
    return this.queue.depth();
  }

  @Post('designs/:id/template-merge')
  templateMerge(@StoreCode() store: string, @Param('id') id: string) {
    return this.templates.stageMerge(id, store);
  }

  @Post('designs/:id/template-merge/finish')
  finishTemplateMerge(@StoreCode() store: string, @Param('id') id: string): Promise<Design> {
    return this.templates.finishMerge(id, store);
  }

  @Get('designs/:id')
  get(@StoreCode() store: string, @Param('id') id: string): Promise<Design> {
    return this.designs.view(id, store);
  }

  @Patch('designs/:id')
  update(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown): Promise<Design> {
    return this.designs.update(id, store, parse(updateSchema, body));
  }

  @Get('designs/:id/tree')
  tree(@StoreCode() store: string, @Param('id') id: string, @Query('version') version?: string): Promise<FileTree> {
    return this.editor.tree(id, store, version ? Number(version) : undefined);
  }

  @Post('designs/:id/blobs')
  async blobs(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown) {
    return { blobs: await this.editor.blobs(id, store, parse(blobsRequestSchema, body).hashes) };
  }

  @Post('designs/:id/files')
  save(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown): Promise<SaveFilesResponse> {
    const input = parse(saveFilesRequestSchema, body);
    return this.editor.save(id, store, input.actor, input.files, input.message);
  }

  @Get('designs/:id/versions')
  async versionsOf(@StoreCode() store: string, @Param('id') id: string, @Query('before') before?: string, @Query('take') take?: string): Promise<Version[]> {
    await this.designs.get(id, store);
    return this.versions.versions(id, { before: before ? Number(before) : undefined, take: take ? Number(take) : undefined });
  }

  @Post('designs/:id/restore')
  async restore(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(restoreRequestSchema, body);
    return { version: await this.editor.restore(id, store, input.actor, input.version) };
  }

  @Post('designs/:id/run-ended')
  async runEnded(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(runEndedRequestSchema, body);
    try {
      const summary = input.summary?.trim() || (input.outcome === 'finished' ? 'Builder changes' : `Builder changes (run ${input.outcome})`);
      return { version: await this.drafts.commit(id, store, input.actor, summary) };
    } finally {
      if (input.actor.runId) await this.drafts.release(id, store, `run:${input.actor.runId}`);
    }
  }

  @Post('designs/:id/format')
  async format(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(formatRequestSchema, body);
    const { design, draft } = await this.designs.get(id, store);
    const session = await this.workspaces.forDraft(design, draft);
    const encoded = Buffer.from(input.text).toString('base64');
    const output = await session.workspace.exec(`printf '%s' ${shellQuote(encoded)} | base64 -d | npx --no-install prettier --stdin-filepath ${shellQuote(input.path)}`, 60_000);
    await this.workspaces.touch(session);
    if (output.exitCode !== 0) throw new BadRequestException(`Prettier couldn't format ${input.path}: ${(output.stderr || output.stdout).split('\n').find(line => line.trim()) ?? 'unknown error'}`);
    return { text: output.stdout };
  }

  @Get('designs/:id/check-result')
  async checkResult(@StoreCode() store: string, @Param('id') id: string, @Query('version') version?: string) {
    const { draft } = await this.designs.get(id, store);
    const row = version ? await this.versions.version(id, Number(version)) : null;
    if (version && !row) throw new BadRequestException(`There is no version ${version} of this design.`);
    return { result: await this.checks.result(store, row?.tree ?? draft.tree) };
  }

  @Post('designs/:id/warm')
  async warm(@StoreCode() store: string, @Param('id') id: string, @Body() body: { for?: 'chat' | 'code' }) {
    const { design, draft } = await this.designs.get(id, store);
    void this.workspaces.forDraft(design, draft).catch(() => undefined);
    if (body?.for === 'chat') void this.browsers.openAgentPreview(design, draft).catch(() => undefined);
    return { warming: true };
  }

  @Post('designs/:id/sessions/stop')
  async stopSessions(@StoreCode() store: string, @Param('id') id: string) {
    const { draft } = await this.designs.get(id, store);
    await Promise.all([this.workspaces.discard(draft.id), this.browsers.discard(draft.id)]);
    return { stopped: true };
  }

  @Post('designs/:id/command')
  async command(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(commandSchema, body);
    const owner = input.actor.runId ? `run:${input.actor.runId}` : `platform:${input.actor.name}`;
    const outcome = await this.drafts.change(id, store, input.actor, { kind: 'command', command: input.command, timeoutMs: input.timeoutMs }, { owner, ownerTtlMs: 10 * 60_000, releaseAfter: !input.actor.runId });
    return outcome.result;
  }

  @Post('designs/:id/check')
  async check(@StoreCode() store: string, @Param('id') id: string, @Body() body: { version?: number }) {
    const { design, draft } = await this.designs.get(id, store);
    const version = body?.version ? await this.versions.version(id, body.version) : null;
    if (body?.version && !version) throw new BadRequestException(`There is no version ${body.version} of this design.`);
    return this.checks.check(design, draft, version?.tree ?? draft.tree, { retryFailed: true });
  }

  @Post('designs/:id/preview-link')
  async previewLink(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown): Promise<PreviewLink> {
    const input = parse(previewLinkRequestSchema, body);
    await this.designs.get(id, store);
    const version = input.version ? await this.versions.version(id, input.version) : null;
    if (input.version && !version) throw new BadRequestException(`There is no version ${input.version} of this design.`);
    const tree = version?.tree ?? null;
    const { token, expiresAt } = this.tokens.sign({ design: id, store, tree, agent: input.agent ?? false }, input.ttlSeconds ?? 4 * 3600);
    return { url: this.tokens.url(id, token, input.path), token, expiresAt, tree };
  }

  @Post('designs/:id/preview-content')
  async previewContent(@StoreCode() store: string, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(previewContentRequestSchema, body);
    await this.designs.get(id, store);
    await this.channel.publishContent(id, input.values);
    return { ok: true };
  }

  @Get('designs/:id/archive')
  async archive(@StoreCode() store: string, @Param('id') id: string, @Res() res: Response, @Query('version') version?: string): Promise<void> {
    const { name, zip } = await this.editor.archive(id, store, version ? Number(version) : undefined);
    res.setHeader('content-type', 'application/zip');
    res.setHeader('content-disposition', `attachment; filename="${name}"`);
    res.end(zip);
  }
}
