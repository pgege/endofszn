import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config';

export interface PreviewGrant {
  design: string;
  store: string;
  tree: string | null;
  agent: boolean;
  exp: number;
}

const encode = (value: Buffer | string) => Buffer.from(value).toString('base64url');

@Injectable()
export class PreviewTokens {
  private readonly secret = config.previewSecret || createHash('sha256').update(`studio-preview:${config.internalKey}`).digest('hex');

  sign(grant: Omit<PreviewGrant, 'exp'>, ttlSeconds: number): { token: string; expiresAt: string } {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const payload = encode(JSON.stringify({ d: grant.design, s: grant.store, t: grant.tree, a: grant.agent ? 1 : 0, e: exp }));
    return { token: `${payload}.${this.signature(payload)}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  verify(token: string): PreviewGrant {
    const [payload, signature] = token.split('.');
    if (!payload || !signature) throw new UnauthorizedException('This preview link is not valid.');
    const expected = Buffer.from(this.signature(payload));
    const presented = Buffer.from(signature);
    if (expected.length !== presented.length || !timingSafeEqual(expected, presented)) throw new UnauthorizedException('This preview link is not valid.');
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { d: string; s: string; t: string | null; a?: number; e: number };
    if (parsed.e * 1000 < Date.now()) throw new UnauthorizedException('This preview link has expired. Open the preview again from the studio.');
    return { design: parsed.d, store: parsed.s, tree: parsed.t ?? null, agent: parsed.a === 1, exp: parsed.e };
  }

  url(design: string, token: string, path = '/'): string {
    return `${config.previewOrigin}/d/${design}/${token}${path.startsWith('/') ? path : `/${path}`}`;
  }

  private signature(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('base64url');
  }
}
