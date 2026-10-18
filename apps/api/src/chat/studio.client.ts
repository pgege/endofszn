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
    const response = await fetch(`${this.base}/internal/studio/designs/${encodeURIComponent(end.design)}/run-ended`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '', 'x-studio-store': end.store },
      body: JSON.stringify({
        actor: { kind: 'builder', name: 'Builder', personId: end.owner.replace(/^admin:/, ''), chatId: end.chat, runId: end.run },
        summary: end.summary,
        outcome: end.outcome,
      }),
      signal: AbortSignal.timeout(30_000),
    }).catch(error => {
      this.logger.warn(`The studio didn't hear that run ${end.run} ended: ${String(error)}`);
      return null;
    });
    if (response && !response.ok) this.logger.warn(`The studio answered ${response.status} when run ${end.run} ended`);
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
