import { BadRequestException, Body, Controller, Headers, HttpCode, NotFoundException, Post, UnauthorizedException } from '@nestjs/common';
import { ARTIFACTS_SDL, ArtifactError, artifactsResolvers, type ArtifactAction } from '@pgege/kaboo-workspace/artifacts';
import { buildSchema, graphql, GraphQLError, type GraphQLSchema } from 'graphql';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../config';
import { logLine } from '../logging';
import type { Brand } from './brand';
import { DesignsService } from './designs.service';

/** Who commerce says is asking: the store (its channel code), the person (or the assistant for them) and their rights. */
interface Caller {
  store: string;
  person: { name: string; canEdit: boolean; canPublish: boolean; canOverride: boolean };
  brand: Brand | null;
}

const decode = <T>(value: string | undefined): T | null => {
  if (!value) return null;
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
};

const ERROR_CODES: Record<ArtifactError['code'], string> = { 'not-found': 'NOT_FOUND', cap: 'LIMIT', conflict: 'CONFLICT', checks: 'CHECKS_FAILED', state: 'BAD_STATE', empty: 'NOTHING_TO_DO' };

/**
 * The designs' GraphQL (kaboo-workspace's artifacts module), for commerce to mount into the Admin API with one
 * forwarding resolver: commerce checks who may do what, and says so in headers signed by the internal key.
 */
@Controller('internal/designs')
export class DesignsGraphqlController {
  private readonly schema: GraphQLSchema = buildSchema(`type Query { _: Boolean }\ntype Mutation { _: Boolean }\n${ARTIFACTS_SDL}`);
  private rootValue?: Record<string, unknown>;

  constructor(private designs: DesignsService) {}

  private root(): Record<string, unknown> {
    if (this.rootValue) return this.rootValue;
    const rights: Record<ArtifactAction, (caller: Caller) => boolean> = {
      read: () => true,
      change: caller => caller.person.canEdit,
      merge: caller => caller.person.canEdit,
      publish: caller => caller.person.canPublish,
      override: caller => caller.person.canOverride,
    };
    const resolvers = artifactsResolvers<Caller>({
      artifacts: this.designs.artifacts,
      store: this.designs.store,
      ownerOf: caller => caller.store,
      userOf: caller => caller.person.name,
      can: (action, caller) => rights[action](caller),
      gitUrl: id => `${config.gitBaseUrl}/${id}.git`,
      starterFiles: caller => this.designs.starterFiles(caller.brand),
      previewUrl: (artifact, commit) => this.designs.previewUrl(artifact.owner, artifact.id, commit),
      screenshot: (artifact, commit, path, screen, frame) => this.designs.screenshot(artifact.owner, artifact.id, commit, path, screen, frame),
    });
    const flat: Record<string, unknown> = {};
    for (const [name, resolve] of Object.entries({ ...resolvers.Query, ...resolvers.Mutation })) {
      flat[name] = (args: unknown, context: Caller) => (resolve as (parent: unknown, args: unknown, context: Caller) => unknown)(null, args, context);
    }
    // A merge makes the next version exactly the draft as previewed, even when newer versions were saved since it
    // started (they stay in the history; the dashboard warns before the merge).
    const merge = flat.mergeChangeRequest as (args: { artifactId: string; number: number }, context: Caller) => unknown;
    flat.mergeChangeRequest = async (args: { artifactId: string; number: number }, context: Caller) => {
      if (context.person.canEdit) await this.designs.prepareMerge(context.store, args.artifactId, args.number);
      return merge(args, context);
    };
    return (this.rootValue = flat);
  }

  /** Commerce: the catalog or the store changed, so the live pages are rendered again (coalesced per store). */
  @Post('rerender')
  @HttpCode(202)
  rerender(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string }) {
    this.authorize(key);
    if (body.store) this.designs.rerender(body.store);
    return { queued: Boolean(body.store) };
  }

  /**
   * Commerce: the preview of a design's revision as the design page shows it (building, ready or failed); starts it
   * if needed, unless `build` is false (the version picker's picture never starts a build).
   */
  @Post('preview')
  @HttpCode(200)
  preview(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string; design?: string; revision?: string; again?: boolean; build?: boolean }) {
    this.authorize(key);
    if (!body.store || !body.design || !body.revision) throw new BadRequestException('store, design and revision are required');
    return (body.again ? this.designs.previewAgain(body.store, body.design, body.revision) : this.designs.previewOf(body.store, body.design, body.revision, body.build !== false)).catch(error => {
      throw new NotFoundException(String((error as Error).message ?? error));
    });
  }

  /** Commerce: a version's live checks again, forgetting what they found (something outside the code changed). */
  @Post('checks-again')
  @HttpCode(200)
  async checksAgain(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string; design?: string; version?: number }) {
    this.authorize(key);
    if (!body.store || !body.design || !Number.isInteger(body.version)) throw new BadRequestException('store, design and version are required');
    const items = await this.designs.checkAgain(body.store, body.design, body.version as number).catch(error => {
      throw new NotFoundException(String((error as Error).message ?? error));
    });
    return items.map(item => ({ ...item, overridable: Boolean(item.overridable) }));
  }

  /** Commerce: a draft's latest push checked again (the dashboard's Check again). */
  @Post('draft-checks')
  @HttpCode(200)
  async draftChecks(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string; design?: string; changeRequest?: number }) {
    this.authorize(key);
    if (!body.store || !body.design || !Number.isInteger(body.changeRequest)) throw new BadRequestException('store, design and changeRequest are required');
    const items = await this.designs.checkDraft(body.store, body.design, body.changeRequest as number).catch(error => {
      throw new NotFoundException(String((error as Error).message ?? error));
    });
    return items.map(item => ({ ...item, overridable: Boolean(item.overridable) }));
  }

  /** Commerce: a new draft starts from an older version instead of the latest. */
  @Post('draft-from')
  @HttpCode(200)
  async draftFrom(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string; design?: string; changeRequest?: number; version?: number }) {
    this.authorize(key);
    if (!body.store || !body.design || !Number.isInteger(body.changeRequest) || !Number.isInteger(body.version)) throw new BadRequestException('store, design, changeRequest and version are required');
    await this.designs.startDraftFrom(body.store, body.design, body.changeRequest as number, body.version as number).catch(error => {
      throw new BadRequestException(String((error as Error).message ?? error));
    });
    return { started: true };
  }

  /** Commerce: the version each open draft of a design started from. */
  @Post('draft-bases')
  @HttpCode(200)
  draftBases(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string; design?: string }) {
    this.authorize(key);
    if (!body.store || !body.design) throw new BadRequestException('store and design are required');
    return this.designs.draftBases(body.store, body.design).catch(error => {
      throw new NotFoundException(String((error as Error).message ?? error));
    });
  }

  /** Commerce: the store's address changed, so the edge points the new address at its live deployment. */
  @Post('routing')
  @HttpCode(200)
  async routing(@Headers('x-internal-key') key: string | undefined, @Body() body: { store?: string }) {
    this.authorize(key);
    return { routed: body.store ? await this.designs.syncRouting(body.store) : false };
  }

  private authorize(key: string | undefined): void {
    const given = Buffer.from(key ?? '');
    const expected = Buffer.from(config.internalKey);
    if (!config.internalKey || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException('Unknown caller');
  }

  @Post('graphql')
  @HttpCode(200)
  async execute(
    @Headers('x-internal-key') key: string | undefined,
    @Headers('x-designs-store') store: string | undefined,
    @Headers('x-designs-person') person: string | undefined,
    @Headers('x-designs-brand') brand: string | undefined,
    @Body() body: { query?: string; variables?: Record<string, unknown> },
  ) {
    this.authorize(key);
    const caller: Caller | null = store && decode(person) ? { store, person: decode<Caller['person']>(person)!, brand: decode<Brand>(brand) } : null;
    if (!caller || typeof body.query !== 'string') return { errors: [{ message: 'A store, a person and a query are required' }] };
    const result = await graphql({ schema: this.schema, source: body.query, variableValues: body.variables ?? {}, rootValue: this.root(), contextValue: caller });
    return {
      data: result.data ?? null,
      ...(result.errors?.length
        ? {
            errors: result.errors.map((error: GraphQLError) => {
              const original = error.originalError;
              const known = original instanceof ArtifactError;
              if (original && !known) logLine('error', { context: 'designs', message: `${error.path?.join('.') ?? 'designs'}: ${original.stack ?? original.message}` });
              const code = known ? ERROR_CODES[original.code] : original ? 'INTERNAL' : 'GRAPHQL_VALIDATION_FAILED';
              return { message: known ? original.message : original ? 'The design service hit an unexpected error' : error.message, path: error.path, extensions: { code, ...(original instanceof ArtifactError && original.details ? { details: original.details } : {}) } };
            }),
          }
        : {}),
    };
  }
}
