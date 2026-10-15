import { Injectable } from '@nestjs/common';
import type { Audience } from './recipes/recipe-library';

export interface SkillUse {
  session: string;
  skill: string;
  title: string;
  audiences: Audience[];
  turnId?: string;
  runId?: string;
}

export type SkillUseAnswer = { ok: true; actor: string } | { ok: false; message: string };

@Injectable()
export class CommerceClient {
  private readonly base = (process.env.COMMERCE_URL ?? 'http://localhost:3101').replace(/\/$/, '');

  async recordUse(use: SkillUse): Promise<SkillUseAnswer> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/internal/assistant-skill-uses`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
        body: JSON.stringify(use),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return { ok: false, message: 'The recipe could not be checked right now. Try again in a moment.' };
    }
    const body = (await res.json().catch(() => ({}))) as { actor?: unknown; message?: unknown };
    if (res.ok && typeof body.actor === 'string') {
      return { ok: true, actor: body.actor };
    }
    return { ok: false, message: typeof body.message === 'string' ? body.message : 'The recipe could not be checked right now.' };
  }
}
