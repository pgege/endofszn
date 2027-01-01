import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Allow, Ctx, Permission, RequestContext, UserInputError } from '@vendure/core';
import gql from 'graphql-tag';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { DesignsForwarder } from './designs-mount';

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

export const designDraftsSchema = gql`
  "An open change request (draft) of a design, and the version it started from."
  type DesignDraftStart {
    "The change request's number."
    changeRequest: Int!
    "Its branch, cr/<number>-<slug>: check it out and push to it."
    branch: String!
    "The version it started from."
    version: Int
  }

  extend type Query {
    """
    The version each open change request of a design started from. One that started from an older version than the
    latest becomes, when merged, exactly itself: it won't include what the versions after its start added. Staff and
    owners.
    """
    designDraftStarts(
      "The design's id."
      artifactId: String!
    ): [DesignDraftStart!]!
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
    ): DesignDraftStart!
  }
`;

interface DraftStart {
  changeRequest: number;
  branch: string;
  version: number | null;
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

/** Drafts that start from any version, and where each open draft started (the workspace service works it out from git). */
@Resolver()
export class DesignDraftsResolver {
  constructor(private forwarder: DesignsForwarder) {}

  @Query()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  designDraftStarts(@Ctx() ctx: RequestContext, @Args() args: { artifactId: string }) {
    if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
    return workspace<DraftStart[]>('draft-bases', { store: ctx.channel.code, design: args.artifactId });
  }

  @Mutation()
  @Allow(manageStorePermission.Permission)
  async openDesignDraft(@Ctx() ctx: RequestContext, @Args() args: { artifactId: string; title: string; fromVersion?: number | null }): Promise<DraftStart> {
    const opened = (await this.forwarder.run(ctx, 'openChangeRequest', { artifactId: args.artifactId, title: args.title }, '{ number branch }')) as { number: number; branch: string };
    if (args.fromVersion != null) await workspace('draft-from', { store: ctx.channel.code, design: args.artifactId, changeRequest: opened.number, version: args.fromVersion });
    const starts = await workspace<DraftStart[]>('draft-bases', { store: ctx.channel.code, design: args.artifactId });
    return starts.find(item => item.changeRequest === opened.number) ?? { changeRequest: opened.number, branch: opened.branch, version: null };
  }
}
