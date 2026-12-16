import { Sha256 } from '@aws-crypto/sha256-js';
import { BedrockAgentCoreClient, GetBrowserSessionCommand, StartBrowserSessionCommand, StopBrowserSessionCommand } from '@aws-sdk/client-bedrock-agentcore';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { SignatureV4 } from '@smithy/signature-v4';
import { Browser, chromium } from 'playwright-core';
import { BrowserProvider, StartedBrowser, Viewport } from './browser-provider';

const region = () => process.env.WEB_BROWSER_REGION || process.env.AWS_REGION || process.env.BEDROCK_REGION || 'us-east-1';
const browserId = () => process.env.WEB_BROWSER_ID || 'aws.browser.v1';

/**
 * AgentCore Browser: Chrome run by AWS, outside our network, reached over a SigV4-signed CDP websocket. The session
 * lives in AWS between calls, so any commerce task can connect to it. WEB_BROWSER_ID picks the browser (our custom
 * one on AWS, or AWS's managed aws.browser.v1).
 */
export class AgentCoreBrowserProvider implements BrowserProvider {
    readonly name = 'agentcore';
    readonly isolated = true;
    private client?: BedrockAgentCoreClient;

    private agentcore(): BedrockAgentCoreClient {
        this.client ??= new BedrockAgentCoreClient({ region: region() });
        return this.client;
    }

    async start(label: string, viewport: Viewport, timeoutSeconds: number): Promise<StartedBrowser> {
        const session = await this.agentcore().send(
            new StartBrowserSessionCommand({
                browserIdentifier: browserId(),
                name: label.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 48),
                sessionTimeoutSeconds: timeoutSeconds,
                viewPort: viewport,
            }),
        );
        if (!session.sessionId) throw new Error('AgentCore started no browser session');
        return { id: session.sessionId, endpoint: null };
    }

    async connect(id: string): Promise<Browser> {
        const host = `bedrock-agentcore.${region()}.amazonaws.com`;
        const path = `/browser-streams/${browserId()}/sessions/${id}/automation`;
        const signer = new SignatureV4({ service: 'bedrock-agentcore', region: region(), credentials: fromNodeProviderChain(), sha256: Sha256 });
        const signed = await signer.sign({ method: 'GET', protocol: 'wss:', hostname: host, path, headers: { host }, query: {} });
        const headers = Object.fromEntries(Object.entries(signed.headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
        return chromium.connectOverCDP(`wss://${host}${path}`, { headers, timeout: 20_000 });
    }

    async alive(id: string): Promise<boolean> {
        try {
            const session = await this.agentcore().send(new GetBrowserSessionCommand({ browserIdentifier: browserId(), sessionId: id }));
            return session.status === 'READY';
        } catch {
            return false;
        }
    }

    async stop(id: string): Promise<void> {
        await this.agentcore()
            .send(new StopBrowserSessionCommand({ browserIdentifier: browserId(), sessionId: id }))
            .catch(() => undefined);
    }
}
