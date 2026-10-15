import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { AssistantPlugin } from '../assistant/assistant.plugin';
import { ShopperSessionModule } from '../tenancy/shopper-session';
import { AgentToolsController } from './agent-tools.controller';
import { ShopperSessionGuard } from './shopper-session.guard';
import { ShopperToolsService } from './shopper-tools.service';

/**
 * The agent's commerce tools as plain HTTP routes under /api/agent, described
 * by openapi/commerce.agent.json for the MCP gateway.
 */
@VendurePlugin({
    imports: [PluginCommonModule, ShopperSessionModule, AssistantPlugin],
    controllers: [AgentToolsController],
    providers: [ShopperToolsService, ShopperSessionGuard],
    compatibility: '^3.8.0',
})
export class AgentToolsPlugin {}
