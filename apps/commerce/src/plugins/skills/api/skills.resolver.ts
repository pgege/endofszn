import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, UserInputError } from '@vendure/core';
import { AssistantSkillUseService, type SkillAudience } from '../../assistant/services/assistant-skill-use.service';
import { SkillsClient, type SkillView } from '../skills.client';

/** The Admin API is the merchant side: its callers, people and the merchant assistant, get the merchant skills. */
const AUDIENCE = 'merchant';

const view = (skill: SkillView) => ({ name: skill.name, description: skill.description, body: skill.body, files: skill.files });

@Resolver()
export class SkillsResolver {
    constructor(
        private client: SkillsClient,
        private uses: AssistantSkillUseService,
    ) {}

    @Query()
    @Allow(Permission.Authenticated)
    async skills(@Args() args: { search?: string | null }) {
        return (await this.client.list(AUDIENCE, args.search)).map(view);
    }

    @Query()
    @Allow(Permission.Authenticated)
    async skill(@Args() args: { name: string }) {
        const skill = await this.client.one(AUDIENCE, args.name);
        return skill ? view(skill) : null;
    }

    /** Records that the assistant used a skill, for the chat and the activity log (an assistant session only). */
    @Mutation()
    @Allow(Permission.Authenticated)
    async recordSkillUse(@Ctx() ctx: RequestContext, @Args() args: { name: string }) {
        const skill = await this.client.one(AUDIENCE, args.name);
        if (!skill) throw new UserInputError(`No skill "${args.name}"`);
        await this.uses.record({ session: ctx.session?.token ?? '', skill: skill.name, title: skill.title, audiences: skill.audiences as SkillAudience[] });
        return true;
    }
}
