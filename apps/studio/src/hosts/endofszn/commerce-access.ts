import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { z } from 'zod';
import { config } from './config';
import { HostAccess, type TerminalCaller } from '../../engine/ports';

const approvalSchema = z.object({ request: z.string(), subject: z.object({ key: z.string(), label: z.string() }), scopes: z.array(z.string()), message: z.string() });

const accessSchema = z.object({
  store: z.string(),
  design: z.string().nullable(),
  person: z.object({ id: z.string(), name: z.string() }),
  actor: z.string(),
  chat: z.string().nullable(),
  run: z.string().nullable(),
  canEdit: z.boolean(),
  approval: approvalSchema.nullable().optional(),
});

const ASSISTANT_NAMES: Record<string, string> = { 'builder-assistant': 'Builder', 'merchant-assistant': 'Assistant' };

@Injectable()
export class CommerceAccess extends HostAccess {
  async caller(token: string): Promise<TerminalCaller> {
    const response = await fetch(`${config.commerceUrl}/internal/studio/access`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': config.internalKey },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    if (response.status === 401) throw new UnauthorizedException(body.message ?? 'This assistant session has ended. Start the chat again.');
    if (response.status === 403) throw new ForbiddenException(body.message ?? 'This person can no longer edit this store’s code.');
    if (!response.ok) throw new Error(`Commerce could not check the session (${response.status})`);
    const access = accessSchema.parse(body);
    if (!access.canEdit) throw new ForbiddenException('Only the store’s owners can change its code.');
    if (!access.design) throw new ForbiddenException('This chat is not working on a design. Open the Storefront studio on a design first.');
    return {
      store: access.store,
      designId: access.design,
      actor: { kind: 'assistant', name: ASSISTANT_NAMES[access.actor] ?? 'Assistant', personId: access.person.id, actingFor: access.person.name, chatId: access.chat, runId: access.run },
      approval: access.approval ?? null,
    };
  }
}
