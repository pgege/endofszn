import { BadGatewayException, Injectable } from '@nestjs/common';

/** A background task running in a chat's computer. */
export interface RunningTask {
  number: number;
  kind: string;
  label: string;
  startedAt: string;
}

/**
 * The workspace service (the agents' computers): decisions on whole script runs (`workspace___sandbox_run`), and the
 * background tasks running in a chat.
 */
@Injectable()
export class WorkspaceClient {
  private readonly base = (process.env.WORKSPACE_URL ?? 'http://localhost:3106').replace(/\/+$/, '');

  /** What's running in the background of a chat's computer (`chat` is `<store>:<conversation>`). */
  async runningTasks(chat: string): Promise<RunningTask[]> {
    const res = await fetch(`${this.base}/internal/workspace/tasks?chat=${encodeURIComponent(chat)}&running=1`, {
      headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new BadGatewayException(`The workspace service answered ${res.status}`);
    }
    return ((await res.json()) as { tasks: RunningTask[] }).tasks;
  }

  /** The person stopped the chat: every task of its computer ends, and no result of them starts a turn. */
  async stopChat(chat: string): Promise<void> {
    const res = await fetch(`${this.base}/internal/workspace/chats/${encodeURIComponent(chat)}/stop`, {
      method: 'POST',
      headers: { 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
    });
    if (!res.ok) {
      throw new BadGatewayException(`The workspace service couldn't stop the chat's tasks (${res.status})`);
    }
  }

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
