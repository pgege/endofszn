import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Allow, Ctx, Permission, RequestContext, UserInputError } from '@vendure/core';
import gql from 'graphql-tag';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { DesignsForwarder } from './designs-mount';

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

export const designDraftsSchema = gql`
  "A change request (a draft) on a design: where it started, whether it has work yet, and what became of it."
  type DesignChangeRequest {
    "Its number: cr/<number>."
    number: Int!
    title: String!
    "Its branch, cr/<number>-<slug>: check it out and push to it."
    branch: String!
    "open, merged or closed."
    status: String!
    openedBy: String!
    createdAt: DateTime!
    updatedAt: DateTime!
    "Its latest commit."
    head: String
    "The version it started from (open ones only)."
    startedFrom: Int
    "Whether it has any work yet: commits past where it started (open ones only; false means nothing to merge)."
    changed: Boolean
    "Whether its latest push is being checked right now (open ones only): its checks and preview arrive when done."
    checking: Boolean
    "The version it became, once merged."
    mergedVersion: Int
  }

  extend type Query {
    """
    A design's change requests, newest first, with the version each open one started from and whether it has work yet.
    One that started from an older version than the latest merges as exactly itself, without what the later versions
    added. Staff and owners.
    """
    designChangeRequests(
      "The design's id."
      artifactId: String!
      "open, merged or closed; every one when left out."
      status: String
    ): [DesignChangeRequest!]!
    "One change request of a design, as designChangeRequests lists them. Staff and owners."
    designChangeRequest(
      "The design's id."
      artifactId: String!
      "The change request's number."
      number: Int!
    ): DesignChangeRequest
  }

  extend type Mutation {
    """
    Opens a change request (a draft) on a design, starting from the latest version, or from an older version with
    fromVersion. Work from the latest version unless the person asks for an older one. Owners.
    """
    openDesignDraft(
      "The design's id."
      artifactId: String!
      "What the change is, in a few words."
      title: String!
      "The version to start from; the latest when left out."
      fromVersion: Int
    ): DesignChangeRequest!
  }
`;

interface DraftStart {
  changeRequest: number;
  branch: string;
  version: number | null;
  changed: boolean;
  checking: boolean;
}

interface ForwardedChangeRequest {
  number: number;
  title: string;
  branch: string;
  status: string;
  openedBy: string;
  createdAt: string;
  updatedAt: string;
  head: string | null;
  mergedVersion: number | null;
}

async function workspace<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${WORKSPACE_URL()}/internal/designs/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!response) throw new UserInputError('Designs are unavailable right now. Try again in a moment.');
  const result = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!response.ok) throw new UserInputError(result?.message ?? 'That design could not be found');
  return result as T;
}

/**
 * Change requests as the dashboard and the assistant need them: listed with where each started and whether it has work
 * (the workspace service works both out from git), and opened from any version.
 */
@Resolver()
export class DesignDraftsResolver {
  constructor(private forwarder: DesignsForwarder) {}

  @Query()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  designChangeRequests(@Ctx() ctx: RequestContext, @Args() args: { artifactId: string; status?: string | null }) {
    return this.list(ctx, args.artifactId, args.status ?? null);
  }

  @Query()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  async designChangeRequest(@Ctx() ctx: RequestContext, @Args() args: { artifactId: string; number: number }) {
    return (await this.list(ctx, args.artifactId, null)).find(cr => cr.number === args.number) ?? null;
  }

  @Mutation()
  @Allow(manageStorePermission.Permission)
  async openDesignDraft(@Ctx() ctx: RequestContext, @Args() args: { artifactId: string; title: string; fromVersion?: number | null }) {
    const opened = (await this.forwarder.run(ctx, 'openChangeRequest', { artifactId: args.artifactId, title: args.title }, '{ number }')) as { number: number };
    if (args.fromVersion != null) await workspace('draft-from', { store: ctx.channel.code, design: args.artifactId, changeRequest: opened.number, version: args.fromVersion });
    const found = (await this.list(ctx, args.artifactId, 'open')).find(cr => cr.number === opened.number);
    if (!found) throw new UserInputError(`Change request ${opened.number} could not be found after opening it`);
    return found;
  }

  private async list(ctx: RequestContext, artifactId: string, status: string | null) {
    if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
    const artifact = (await this.forwarder.run(ctx, 'artifact', { id: artifactId }, '{ changeRequests { number title branch status openedBy createdAt updatedAt head mergedVersion } }')) as {
      changeRequests: ForwardedChangeRequest[];
    } | null;
    if (!artifact) throw new UserInputError('That design could not be found');
    const starts = new Map((await workspace<DraftStart[]>('draft-bases', { store: ctx.channel.code, design: artifactId })).map(start => [start.changeRequest, start]));
    return artifact.changeRequests
      .filter(cr => !status || cr.status === status)
      .sort((a, b) => b.number - a.number)
      .map(cr => {
        const start = starts.get(cr.number);
        return { ...cr, startedFrom: start?.version ?? null, changed: start?.changed ?? null, checking: start?.checking ?? null };
      });
  }
}
