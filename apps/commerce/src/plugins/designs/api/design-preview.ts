import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
  Allow,
  Ctx,
  Permission,
  RequestContext,
  UserInputError,
} from '@vendure/core';
import gql from 'graphql-tag';
import { manageStorePermission } from '../../tenancy/tenant-permissions';

const WORKSPACE_URL = () =>
  (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

export const designPreviewSchema = gql`
  "A revision's preview, as the design page shows it."
  type DesignPreview {
    "building, ready or failed; none when asked with build false and nothing has built it."
    status: String!
    "Where it can be seen, once ready."
    url: String
    "A small picture of its home page (640 by 400), taken once it's built."
    thumbnail: String
    "Why the build failed (the end of its output), when it did."
    problem: String
  }

  extend type Query {
    """
    The preview of a design's revision: ready (with its address), building, or failed (with why). Asking starts the
    build when nothing has (unless build is false), and the store's live updates say when a build finishes
    (design.updated), so the page asks again then. Staff and owners.
    """
    designPreview(
      "The design's id."
      design: String!
      "v<number>, cr/<number> or a commit."
      revision: String!
      "Start the build when nothing has; true when left out."
      build: Boolean
    ): DesignPreview!
  }

  extend type Mutation {
    """
    Builds a revision's preview again after it failed for a reason outside the design's code (a service was briefly
    unreachable). A change to the code gets a new preview by itself. Owners.
    """
    buildDesignPreviewAgain(
      "The design's id."
      design: String!
      "v<number>, cr/<number> or a commit."
      revision: String!
    ): DesignPreview!
  }
`;

interface DesignPreview {
  status: 'building' | 'ready' | 'failed' | 'none';
  url: string | null;
  thumbnail: string | null;
  problem: string | null;
}

/** The design page's preview, asked of the workspace service, which keeps and builds previews. */
@Resolver()
export class DesignPreviewResolver {
  @Query()
  @Allow(Permission.ReadCatalog, manageStorePermission.Permission)
  designPreview(
    @Ctx() ctx: RequestContext,
    @Args() args: { design: string; revision: string; build?: boolean | null },
  ): Promise<DesignPreview> {
    return this.ask(ctx, args, false, args.build !== false);
  }

  @Mutation()
  @Allow(manageStorePermission.Permission)
  buildDesignPreviewAgain(
    @Ctx() ctx: RequestContext,
    @Args() args: { design: string; revision: string },
  ): Promise<DesignPreview> {
    return this.ask(ctx, args, true);
  }

  private async ask(
    ctx: RequestContext,
    args: { design: string; revision: string },
    again: boolean,
    build = true,
  ): Promise<DesignPreview> {
    if (ctx.channel.code === DEFAULT_CHANNEL_CODE)
      throw new UserInputError('Select a store first');
    const response = await fetch(
      `${WORKSPACE_URL()}/internal/designs/preview`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
        },
        body: JSON.stringify({
          store: ctx.channel.code,
          design: args.design,
          revision: args.revision,
          again,
          build,
        }),
        signal: AbortSignal.timeout(20_000),
      },
    ).catch(() => null);
    if (response?.status === 404)
      throw new UserInputError('That design or revision could not be found');
    if (!response?.ok)
      throw new UserInputError(
        'Previews are unavailable right now. Try again in a moment.',
      );
    return (await response.json()) as DesignPreview;
  }
}
