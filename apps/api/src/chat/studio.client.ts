import { Injectable, Logger } from '@nestjs/common';

export interface RunEnd {
  store: string;
  design: string;
  owner: string;
  chat: string;
  run: string;
  summary: string | null;
  outcome: 'finished' | 'stopped' | 'failed';
}

@Injectable()
export class StudioClient {
  private readonly logger = new Logger(StudioClient.name);
  private readonly base = (process.env.STUDIO_INTERNAL_URL ?? 'http://localhost:3105').replace(/\/+$/, '');

  async runEnded(end: RunEnd): Promise<void> {
    const principal = { kind: 'assistant', name: 'Builder', personId: end.owner.replace(/^admin:/, ''), chatId: end.chat, runId: end.run };
    const response = await fetch(`${this.base}/internal/studio/graphql`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '',
        'x-studio-store': end.store,
        'x-studio-principal': Buffer.from(JSON.stringify(principal)).toString('base64url'),
      },
      body: JSON.stringify({
        query: 'mutation($design: String!, $summary: String, $outcome: String!) { endStudioRun(design: $design, summary: $summary, outcome: $outcome) { number } }',
        variables: { design: end.design, summary: end.summary, outcome: end.outcome },
      }),
      signal: AbortSignal.timeout(30_000),
    }).catch(error => {
      this.logger.warn(`The studio didn't hear that run ${end.run} ended: ${String(error)}`);
      return null;
    });
    if (!response) return;
    const body = (await response.json().catch(() => null)) as { errors?: Array<{ message: string }> } | null;
    if (!response.ok || body?.errors?.length) this.logger.warn(`The studio couldn't end run ${end.run}: ${body?.errors?.[0]?.message ?? response.status}`);
  }
}

export function summaryOf(text: string): string | null {
  const first = text
    .replace(/[`*_#>]/g, '')
    .split(/\n+/)
    .map(line => line.trim())
    .find(Boolean);
  if (!first) return null;
  const sentence = first.match(/^.*?[.!?](\s|$)/)?.[0]?.trim() ?? first;
  return sentence.length > 120 ? `${sentence.slice(0, 117)}…` : sentence;
}
