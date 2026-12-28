import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { SKILLS_SDL } from '@pgege/kaboo-workspace/skills';
import gql from 'graphql-tag';
import { AssistantPlugin } from '../assistant/assistant.plugin';
import { SkillsResolver } from './api/skills.resolver';
import { SkillsClient } from './skills.client';

/**
 * Skills (the assistants' recipes, in the Agent Skills format) in the Admin API, from the skills service, so the
 * agents' command-line tool gets `skills list`, `skills get` and `skill-uses record` like every other command.
 */
@VendurePlugin({
    imports: [PluginCommonModule, AssistantPlugin],
    providers: [SkillsClient],
    adminApiExtensions: { schema: gql(SKILLS_SDL), resolvers: [SkillsResolver] },
    compatibility: '^3.8.0',
})
export class SkillsPlugin {}
