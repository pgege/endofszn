import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Allow, Ctx, EventBus, Permission, RequestContext, UserInputError } from '@vendure/core';
import gql from 'graphql-tag';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { redisConnection } from '../../../redis';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { DesignActionFinishedEvent } from '../designs.events';
import { DesignsForwarder } from './designs-mount';

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

export const designActionsSchema = gql`
  "A merge, publish or check run in the background, and what it found once it finished."
  type DesignAction {
    "Ask for it by this id."
    id: String!
    "merge, publish or checks."
    kind: String!
    "The design's id."
    design: String!
    "running, done or failed."
    status: String!
    "What it returned when done, as JSON: a merge's MergeResult, a publish's LiveVersion, the checks' [CheckResult]."
    result: String
    "Why it failed, when it did."
    problem: String
  }

  extend type Query {
    """
    A background design action started by this store's dashboard, with its result once finished. The store's live
    updates say when it finishes (design.updated with change action and its id). Staff and owners.
    """
    designAction(
      "The action's id."
      id: String!
    ): DesignAction
  }

  extend type Mutation {
    """
    Merges a change request into the next version in the background; the answer comes at once and the result arrives
    through designAction. For the dashboard, whose requests can't wait as long as the merge checks take (the assistant
    uses mergeChangeRequest). Owners.
    """
    startDesignMerge(
      "The design's id."
      design: String!
      "The change request's number."
      changeRequest: Int!
    ): DesignAction!
    """
    Publishes a version in the background (its checks before going live run first); the result arrives through
    designAction. Owners; only people may publish past failed checks.
    """
    startDesignPublish(
      "The design's id."
      design: String!
      "The version number."
      version: Int!
      "Publish past failed checks that allow it; false when left out."
      override: Boolean
    ): DesignAction!
    """
    Runs a version's checks before going live in the background; the result arrives through designAction. With again,
    forgets what they found last time first (for causes outside the code: a picture added since, a service that was
    down), which is for owners. Staff and owners.
    """
    startDesignChecks(
      "The design's id."
      design: String!
      "The version number."
      version: Int!
      "Run them again instead of using the last result."
      again: Boolean
    ): DesignAction!
    """
    Checks a draft's latest push again in the background (the type check, the production build and its preview); the
    result arrives through designAction. Checks that already ran for those files keep their result, checks that
    couldn't run run again, and a failed preview is built again. Staff and owners.
    """
    startDraftChecks(
      "The design's id."
      design: String!
      "The change request's number."
      changeRequest: Int!
    ): DesignAction!
  }
`;

const CHECK = '{ name status message blocks overridable }';
/** How long an action may run: as long as the forwarded request may take. Past it, a running action was lost. */
const LIMIT_MS = 15 * 60_000;
const KEEP_SECONDS = 24 * 60 * 60;

interface ActionRecord {
  id: string;
  kind: 'merge' | 'publish' | 'checks';
  design: string;
  status: 'running' | 'done' | 'failed';
  result: string | null;
  problem: string | null;
  startedAt: number;
}

const keyOf = (store: string, id: string) => `design-action:${store}:${id}`;

/**
 * Long design actions run after the request has answered, so no request waits on the merge checks or the page checks
 * (CloudFront drops a request after 60 seconds). Each goes through the designs forwarder like any design field (the
 * same permissions, headers and activity log); its record is kept in Redis for a day, so any commerce server can answer
 * designAction, and the store's live stream says when it finished.
 */
@Injectable()
export class DesignActionsService implements OnApplicationShutdown {
  private readonly redis = new Redis({ ...redisConnection, lazyConnect: true, maxRetriesPerRequest: 1 });

  constructor(
    private forwarder: DesignsForwarder,
    private eventBus: EventBus,
  ) {}

  async start(ctx: RequestContext, kind: ActionRecord['kind'], design: string, work: () => Promise<unknown>): Promise<ActionRecord> {
    const record: ActionRecord = { id: randomUUID(), kind, design, status: 'running', result: null, problem: null, startedAt: Date.now() };
    await this.save(ctx.channel.code, record);
    void work()
      .then(result => this.finish(ctx, { ...record, status: 'done', result: JSON.stringify(result ?? null) }))
      .catch(error => this.finish(ctx, { ...record, status: 'failed', problem: error instanceof Error ? error.message : String(error) }));
    return record;
  }

  merge(ctx: RequestContext, design: string, changeRequest: number) {
    return this.start(ctx, 'merge', design, () =>
      this.forwarder.run(ctx, 'mergeChangeRequest', { artifactId: design, number: changeRequest }, `{ merged reason conflicts checks ${CHECK} version { number } published publishChecks ${CHECK} }`),
    );
  }

  publish(ctx: RequestContext, design: string, version: number, override: boolean) {
    return this.start(ctx, 'publish', design, () => this.forwarder.run(ctx, 'setLiveVersion', { artifactId: design, version, override }, '{ version overrides setAt }'));
  }

  checks(ctx: RequestContext, design: string, version: number, again: boolean) {
    return this.start(ctx, 'checks', design, () =>
      again ? this.fromWorkspace('checks-again', { store: ctx.channel.code, design, version }) : this.forwarder.run(ctx, 'checkArtifactVersion', { artifactId: design, version }, CHECK),
    );
  }

  draftChecks(ctx: RequestContext, design: string, changeRequest: number) {
    return this.start(ctx, 'checks', design, () => this.fromWorkspace('draft-checks', { store: ctx.channel.code, design, changeRequest }));
  }

  async get(ctx: RequestContext, id: string): Promise<ActionRecord | null> {
    const raw = /^[0-9a-f-]{36}$/.test(id) ? await this.redis.get(keyOf(ctx.channel.code, id)) : null;
    if (!raw) return null;
    const record = JSON.parse(raw) as ActionRecord;
    // A server that stopped mid-action never finishes it: past the limit it's reported as lost.
    if (record.status === 'running' && Date.now() - record.startedAt > LIMIT_MS) {
      return { ...record, status: 'failed', problem: "It didn't finish (the server restarted). Look at the design's versions, then try again if needed." };
    }
    return record;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }

  /**
   * Checks the workspace runs itself: a version's live checks again (checks-again, forgetting the last result) or a
   * draft's latest push (draft-checks).
   */
  private async fromWorkspace(path: 'checks-again' | 'draft-checks', body: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(`${WORKSPACE_URL()}/internal/designs/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(LIMIT_MS),
    }).catch(() => null);
    if (response?.status === 404) throw new UserInputError(path === 'draft-checks' ? "That draft isn't open, or the design could not be found" : 'That design or version could not be found');
    if (!response?.ok) throw new UserInputError("The checks couldn't run right now. Try again in a moment.");
    return response.json();
  }

  private async finish(ctx: RequestContext, record: ActionRecord): Promise<void> {
    await this.save(ctx.channel.code, record).catch(() => undefined);
    await this.eventBus.publish(new DesignActionFinishedEvent(ctx, ctx.channel, record.design, record.id));
  }

  private async save(store: string, record: ActionRecord): Promise<void> {
    await this.redis.set(keyOf(store, record.id), JSON.stringify(record), 'EX', KEEP_SECONDS);
  }
}

const inStore = (ctx: RequestContext) => {
  if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
};

@Resolver()
export class DesignActionsResolver {
  constructor(private actions: DesignActionsService) {}

  @Query()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  designAction(@Ctx() ctx: RequestContext, @Args() args: { id: string }) {
    inStore(ctx);
    return this.actions.get(ctx, args.id);
  }

  @Mutation()
  @Allow(manageStorePermission.Permission)
  startDesignMerge(@Ctx() ctx: RequestContext, @Args() args: { design: string; changeRequest: number }) {
    inStore(ctx);
    return this.actions.merge(ctx, args.design, args.changeRequest);
  }

  @Mutation()
  @Allow(manageStorePermission.Permission)
  startDesignPublish(@Ctx() ctx: RequestContext, @Args() args: { design: string; version: number; override?: boolean | null }) {
    inStore(ctx);
    return this.actions.publish(ctx, args.design, args.version, Boolean(args.override));
  }

  @Mutation()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  startDesignChecks(@Ctx() ctx: RequestContext, @Args() args: { design: string; version: number; again?: boolean | null }) {
    inStore(ctx);
    if (args.again && !ctx.userHasPermissions([manageStorePermission.Permission as Permission])) throw new UserInputError('Only owners can run the checks again');
    return this.actions.checks(ctx, args.design, args.version, Boolean(args.again));
  }

  @Mutation()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  startDraftChecks(@Ctx() ctx: RequestContext, @Args() args: { design: string; changeRequest: number }) {
    inStore(ctx);
    return this.actions.draftChecks(ctx, args.design, args.changeRequest);
  }
}
