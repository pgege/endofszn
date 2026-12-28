import { Controller, Post, Req, Res } from '@nestjs/common';
import { Channel, TransactionalConnection } from '@vendure/core';
import type { Request, Response } from 'express';
import { COMPUTER_CALL_HEADER, signComputerCall } from '../computer-call';
import { ownApiUrl } from '../mcp/assistant-schema.service';
import { AssistantSessionService } from '../services/assistant-session.service';
import { SessionService } from '@vendure/core';

interface TokenOwner {
  actingFor: string;
  chat: string;
  run: string;
  toolCall: string;
  scriptRun: string;
  mayChange: boolean;
}

const WORKSPACE_URL = () => (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/$/, '');

/**
 * Where agents' computers send GraphQL (eos, scripts), with the command token their command runs with. Commerce asks
 * the workspace service whose call the token carries, then runs it on its own Admin API as that person's assistant
 * session, in their store, marked as a computer call (signed) so the approval guard knows whether the command's run
 * was approved to change the store. Permissions, limits, the deny list and the activity log apply as for any call.
 */
@Controller('api/agent/computer')
export class ComputerController {
  constructor(
    private connection: TransactionalConnection,
    private sessions: SessionService,
    private assistants: AssistantSessionService,
  ) {}

  @Post('graphql')
  async graphql(@Req() req: Request, @Res() res: Response): Promise<void> {
    const token = (req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
    const owner = token ? await this.resolve(token) : null;
    if (!owner) {
      res.status(401).json({ errors: [{ message: 'This command token has ended (its command finished) or was never issued.', extensions: { code: 'UNAUTHORIZED' } }] });
      return;
    }
    const assistant = await this.assistants.assistantOf(await this.sessions.getSessionFromToken(owner.actingFor));
    if (!assistant || assistant === 'expired') {
      res.status(401).json({ errors: [{ message: "The person's sign-in has ended. Ask them to sign in again.", extensions: { code: 'UNAUTHORIZED' } }] });
      return;
    }
    const store = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: assistant.channelId } });
    if (!store) {
      res.status(404).json({ errors: [{ message: 'The store is gone.', extensions: { code: 'NOT_FOUND' } }] });
      return;
    }
    const headers: Record<string, string> = {
      authorization: `Bearer ${owner.actingFor}`,
      'vendure-token': store.token,
      'x-endofszn-run-id': owner.run.slice(0, 100),
      'x-endofszn-tool-call-id': owner.toolCall.slice(0, 100),
      [COMPUTER_CALL_HEADER]: signComputerCall({ scriptRun: owner.scriptRun, toolCall: owner.toolCall, mayChange: owner.mayChange }),
    };
    const multipart = (req.header('content-type') ?? '').startsWith('multipart/form-data');
    let body: BodyInit;
    if (multipart) {
      // A file upload (the GraphQL multipart request): pass the body through untouched.
      headers['content-type'] = req.header('content-type')!;
      headers['apollo-require-preflight'] = 'true';
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      body = Buffer.concat(chunks);
    } else {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(req.body ?? {});
    }
    const answer = await fetch(ownApiUrl('admin'), { method: 'POST', headers, body, signal: AbortSignal.timeout(120_000) });
    res.status(answer.status).type(answer.headers.get('content-type') ?? 'application/json').send(Buffer.from(await answer.arrayBuffer()));
  }

  private async resolve(token: string): Promise<TokenOwner | null> {
    const response = await fetch(`${WORKSPACE_URL()}/internal/workspace/tokens/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    return response?.ok ? ((await response.json()) as TokenOwner) : null;
  }
}
