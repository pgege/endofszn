import { BadGatewayException, Injectable } from '@nestjs/common';

/** The workspace service (the agents' computers): decisions on whole script runs (`workspace___sandbox_run`). */
@Injectable()
export class WorkspaceClient {
  private readonly base = (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/+$/, '');

  async decide(request: string, body: { conversation: string; decision: string; scope?: string; reason?: string }): Promise<void> {
    const res = await fetch(`${this.base}/internal/workspace/approvals/${encodeURIComponent(request)}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const reason = await res
        .json()
        .then((answer: { message?: unknown }) => (typeof answer?.message === 'string' ? answer.message : null))
        .catch(() => null);
      throw new BadGatewayException(reason ? `Your answer wasn't recorded: ${reason}` : `Your answer wasn't recorded: the workspace service answered ${res.status}`);
    }
  }
}
