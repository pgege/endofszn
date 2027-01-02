import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PostgresThreadFeed, PostgresThreadInbox, type KabooEvent } from '@pgege/kaboo-runtime/inbox';
import { SqlStore, Tasks, type TaskRecord } from '@pgege/kaboo-workspace/server';
import { CommerceClient } from '../commerce.client';
import { Database } from '../database';
import { logLine } from '../logging';

/**
 * Background work in the assistant's chats: commands the assistant starts with `tasks start`, the checks and preview a
 * push starts, and commands whose tool call the gateway gave up on. Each task ends once, and its end is delivered:
 *
 * - to the assistant, as an event in its chat's inbox (kaboo-runtime's, in the same database as the tasks), which starts
 *   its next turn once the chat is free; an insert keyed by the task, so delivering again adds nothing;
 * - to the person, live: their status line shows what's running.
 *
 * The chat is `<store>:<conversation>`; the assistant's thread is the conversation.
 */
@Injectable()
export class TasksService implements OnModuleDestroy {
  readonly tasks: Tasks;
  private readonly inbox: PostgresThreadInbox;
  private readonly feed: PostgresThreadFeed;

  constructor(
    database: Database,
    private commerce: CommerceClient,
  ) {
    this.inbox = new PostgresThreadInbox({ pool: database.pool });
    // Only to announce deliveries: the api's runners listen and start the chat's next turn.
    this.feed = new PostgresThreadFeed({ pool: database.pool });
    this.tasks = new Tasks({
      store: new SqlStore(database.query),
      onStarted: task => this.tell(task),
      onFinished: task => this.finished(task),
      onError: (error, context) => logLine('warn', { context: 'tasks', message: `Task ${context.task}: ${context.op} failed: ${String(error)}` }),
    });
  }

  /** After a restart: delivers ends that weren't, and runs interrupted checks again (their results are kept per commit). */
  async recover(checks: (task: TaskRecord) => ((task: TaskRecord) => Promise<{ status: 'passed' | 'failed' | 'couldnt'; summary?: string; result?: unknown }>) | null): Promise<void> {
    await this.inbox.migrate();
    await this.tasks.recover(task => (task.kind === 'checks' ? checks(task) : null));
  }

  /**
   * The person stopped the chat (Stop, or Stop all in its task list): `stop` ends every task of it without delivering
   * any end, results already waiting for the assistant are discarded, and the person's task list hears each stop.
   */
  async stopChat(chat: string, stop: (chat: string) => Promise<TaskRecord[]>): Promise<TaskRecord[]> {
    const stopped = await stop(chat);
    await this.inbox.discard(conversationOf(chat));
    for (const task of stopped) await this.tell(task);
    logLine('info', { context: 'tasks', event: 'chat.stopped', message: `${chat}: stopped ${stopped.length} task(s)` });
    return stopped;
  }

  private async finished(task: TaskRecord): Promise<void> {
    const conversation = conversationOf(task.chat);
    const event: KabooEvent = {
      id: `task:${task.id}`,
      kind: 'task.finished',
      title: titleOf(task),
      ...(bodyOf(task) ? { body: bodyOf(task) } : {}),
      status: task.status === 'running' ? 'couldnt' : task.status,
      data: { task: task.number, kind: task.kind, ...(task.subject ?? {}) },
    };
    // Delivered to the assistant first (the part that matters); the live update is best effort.
    await this.inbox.add(conversation, event);
    await this.feed.publishInbox(conversation, 'workspace');
    logLine('info', { context: 'tasks', event: 'task.finished', message: `${task.chat} task ${task.number} ${task.status}: ${task.summary ?? ''}` });
    await this.tell(task).catch(() => undefined);
  }

  private async tell(task: TaskRecord): Promise<void> {
    if (task.status === 'running') logLine('info', { context: 'tasks', event: 'task.started', message: `${task.chat} task ${task.number}: ${task.label}` });
    await this.commerce
      .assistantTask(conversationOf(task.chat), {
        number: task.number,
        kind: task.kind,
        label: task.label,
        status: task.status,
        ...(task.summary ? { summary: task.summary } : {}),
        startedAt: task.createdAt.toISOString(),
        ...(task.finishedAt ? { finishedAt: task.finishedAt.toISOString() } : {}),
      })
      .catch(error => logLine('warn', { context: 'tasks', message: `Telling the person about task ${task.number} failed: ${String(error)}` }));
  }

  async onModuleDestroy(): Promise<void> {
    await this.feed.close().catch(() => undefined);
  }
}

/** The assistant's thread for a chat (`<store>:<conversation>`). */
export function conversationOf(chat: string): string {
  return chat.slice(chat.indexOf(':') + 1);
}

/** One line for the person and the assistant: what it was and how it ended. */
function titleOf(task: TaskRecord): string {
  const how = { passed: 'finished', failed: 'failed', couldnt: "couldn't run", stopped: 'was stopped', running: 'is running' }[task.status];
  return `Task ${task.number} ${how}: ${task.label}${task.summary ? ` (${task.summary})` : ''}`;
}

/** What the assistant needs to act on it: a failure's output, the preview's address, and where the full output is. */
function bodyOf(task: TaskRecord): string | undefined {
  const result = (task.result ?? {}) as { tail?: string; lines?: string[] };
  const parts: string[] = [];
  if (Array.isArray(result.lines) && result.lines.length) parts.push(result.lines.join('\n'));
  else if (task.status !== 'passed' && result.tail) parts.push(result.tail.split('\n').slice(-12).join('\n'));
  parts.push(`Details: tasks show ${task.number}; output: tasks output ${task.number}.`);
  return parts.join('\n');
}
