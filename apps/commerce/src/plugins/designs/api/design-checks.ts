import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Allow, Ctx, RequestContext, UserInputError } from '@vendure/core';
import gql from 'graphql-tag';
import { manageStorePermission } from '../../tenancy/tenant-permissions';

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

export const designChecksSchema = gql`
  extend type Mutation {
    """
    Runs a version's checks before going live again, forgetting what they found last time: for failures caused
    outside the design's code (a product picture added since, a service briefly unreachable). The checks run again by
    themselves when the code or the store's settings change. Owners.
    """
    checkDesignVersionAgain(
      "The design's id."
      design: String!
      "The version number."
      version: Int!
    ): [CheckResult!]!
  }
`;

interface CheckResult {
  name: string;
  status: string;
  message: string | null;
  blocks: boolean;
  overridable: boolean;
}

/** Checks a design's version again, in the workspace service, which keeps the checks' results. */
@Resolver()
export class DesignChecksResolver {
  @Mutation()
  @Allow(manageStorePermission.Permission)
  async checkDesignVersionAgain(@Ctx() ctx: RequestContext, @Args() args: { design: string; version: number }): Promise<CheckResult[]> {
    if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Select a store first');
    const response = await fetch(`${WORKSPACE_URL()}/internal/designs/checks-again`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify({ store: ctx.channel.code, design: args.design, version: args.version }),
      // The page checks open every page in a browser: as long as the forwarded checkArtifactVersion may take.
      signal: AbortSignal.timeout(15 * 60_000),
    }).catch(() => null);
    if (response?.status === 404) throw new UserInputError('That design or version could not be found');
    if (!response?.ok) throw new UserInputError("The checks couldn't run right now. Try again in a moment.");
    return (await response.json()) as CheckResult[];
  }
}
