import { Sha256 } from '@aws-crypto/sha256-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { SignatureV4 } from '@smithy/signature-v4';
import { createHash } from 'node:crypto';
import { Agent as UndiciAgent, fetch as undiciFetch } from 'undici';

export interface AgentTarget {
  runtimeArn: string | null;
  localUrl: string;
}

export function agentInvocationsUrl(target: AgentTarget): string {
  if (target.runtimeArn) {
    const region = process.env.AWS_REGION ?? target.runtimeArn.split(':')[3];
    return `https://bedrock-agentcore.${region}.amazonaws.com/runtimes/${encodeURIComponent(target.runtimeArn)}/invocations?qualifier=DEFAULT`;
  }
  return target.localUrl.endsWith('/invocations') ? target.localUrl : `${target.localUrl}/invocations`;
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

export function agentFetchFor(target: AgentTarget) {
  return async function agentFetch(url: string, init: RequestInit): Promise<Response> {
    const headers = Object.fromEntries(new Headers(init.headers));
    if (target.runtimeArn && typeof init.body === 'string') {
      const destination = new URL(url);
      let threadId = 'no-thread';
      try {
        threadId = (JSON.parse(init.body) as { threadId?: string }).threadId ?? threadId;
      } catch {
      }
      const signed = await agentCoreSigner(destination.hostname.split('.')[1]).sign({
        method: 'POST',
        protocol: destination.protocol,
        hostname: destination.hostname,
        path: destination.pathname,
        query: Object.fromEntries(destination.searchParams),
        headers: {
          ...headers,
          host: destination.hostname,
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
  };
}
