import { Sha256 } from '@aws-crypto/sha256-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { SignatureV4 } from '@smithy/signature-v4';
import { createHash } from 'node:crypto';
import { Agent as UndiciAgent, fetch as undiciFetch } from 'undici';

export function agentRuntimeArn(): string | null {
  return process.env.AGENT_RUNTIME_ARN || null;
}

export function agentInvocationsUrl(): string {
  const arn = agentRuntimeArn();
  if (arn) {
    const region = process.env.AWS_REGION ?? arn.split(':')[3];
    return `https://bedrock-agentcore.${region}.amazonaws.com/runtimes/${encodeURIComponent(arn)}/invocations?qualifier=DEFAULT`;
  }
  const url = process.env.AGENT_SERVICE_URL ?? 'http://localhost:8101/invocations';
  return url.endsWith('/invocations') ? url : `${url}/invocations`;
}

export function agentSessionId(threadId: string): string {
  return createHash('sha256').update(threadId).digest('hex');
}

const streamDispatcher = new UndiciAgent({ bodyTimeout: 0, allowH2: false });

let signer: SignatureV4 | undefined;

function agentCoreSigner(region: string): SignatureV4 {
  signer ??= new SignatureV4({
    service: 'bedrock-agentcore',
    region,
    credentials: fromNodeProviderChain(),
    sha256: Sha256,
  });
  return signer;
}

export async function agentFetch(url: string, init: RequestInit): Promise<Response> {
  const headers = Object.fromEntries(new Headers(init.headers));
  if (agentRuntimeArn() && typeof init.body === 'string') {
    const target = new URL(url);
    let threadId = 'no-thread';
    try {
      threadId = (JSON.parse(init.body) as { threadId?: string }).threadId ?? threadId;
    } catch {
    }
    const signed = await agentCoreSigner(target.hostname.split('.')[1]).sign({
      method: 'POST',
      protocol: target.protocol,
      hostname: target.hostname,
      path: target.pathname,
      query: Object.fromEntries(target.searchParams),
      headers: {
        ...headers,
        host: target.hostname,
        'x-amzn-bedrock-agentcore-runtime-session-id': agentSessionId(threadId),
      },
      body: init.body,
    });
    return undiciFetch(url, {
      method: 'POST',
      headers: signed.headers,
      body: init.body,
      signal: init.signal ?? undefined,
      dispatcher: streamDispatcher,
    }) as unknown as Promise<Response>;
  }
  return undiciFetch(url, {
    ...(init as Parameters<typeof undiciFetch>[1]),
    headers,
    dispatcher: streamDispatcher,
  }) as unknown as Promise<Response>;
}
