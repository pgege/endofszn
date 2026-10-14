import { emitAgentOpenApi } from '@endofszn/service-kit';
import path from 'node:path';
import './plugins/agent-tools/agent-tools.controller';

const names = emitAgentOpenApi({
    title: 'EndofSzn commerce agent tools',
    serverUrl: process.env.AGENT_OPENAPI_SERVER_URL ?? `http://localhost:${process.env.COMMERCE_PORT ?? 3101}`,
    outFile: path.join(__dirname, '../openapi/commerce.agent.json'),
});
console.log(`Wrote openapi/commerce.agent.json with ${names.length} tools: ${names.join(', ')}`);
