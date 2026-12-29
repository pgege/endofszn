import { Injectable, OnModuleInit } from '@nestjs/common';
import { Database } from './database';
import { logLine } from './logging';

/**
 * Where the agents' time goes: every sandbox_run (with its stages) and every piece of design work on our side
 * (checks, previews, screenshots, publishing, and their steps), one row each in ws_timing, for measuring latency.
 */
@Injectable()
export class Timings implements OnModuleInit {
  constructor(private database: Database) {}

  async onModuleInit(): Promise<void> {
    await this.database.query(`
      create table if not exists ws_timing (
        id bigserial primary key,
        at timestamptz not null default now(),
        kind text not null,
        chat text,
        ref text,
        ms integer not null,
        detail jsonb not null default '{}'
      );
      create index if not exists ws_timing_at on ws_timing (at);
    `);
  }

  record(kind: string, ms: number, context: { chat?: string; ref?: string; detail?: Record<string, unknown> } = {}): void {
    void this.database
      .query('insert into ws_timing (kind, chat, ref, ms, detail) values ($1, $2, $3, $4, $5)', [kind, context.chat ?? null, context.ref ?? null, Math.round(ms), JSON.stringify(context.detail ?? {})])
      .catch(error => logLine('warn', { context: 'timings', message: `Couldn't record a timing: ${String(error)}` }));
  }

  /** Runs work and records how long it took. */
  async time<T>(kind: string, context: { chat?: string; ref?: string; detail?: Record<string, unknown> }, work: () => Promise<T>): Promise<T> {
    const started = performance.now();
    try {
      return await work();
    } finally {
      this.record(kind, performance.now() - started, context);
    }
  }
}
