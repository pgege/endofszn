import { Injectable } from '@nestjs/common';
import type { SkillBundle } from '@pgege/kaboo-workspace/skills';
import { config } from './config';

@Injectable()
export class SkillsClient {
  /** An audience's skills as files, with a version that changes when they do. */
  async bundle(audience: string): Promise<SkillBundle> {
    const response = await fetch(`${config.skillsUrl}/internal/skills/bundle/${encodeURIComponent(audience)}`, {
      headers: { 'x-internal-key': config.internalKey },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`the skills service answered ${response.status}`);
    const body = (await response.json()) as { version: string; files: Array<{ path: string; data: string }> };
    return { version: body.version, files: body.files.map(file => ({ path: file.path, data: Buffer.from(file.data, 'base64') })) };
  }
}
