import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool } from 'pg';
import { config } from './config';

/** The workspace service's one connection pool (computers, approvals, designs), shared by its stores. */
@Injectable()
export class Database implements OnModuleDestroy {
  readonly pool = new Pool({ connectionString: config.databaseUrl, max: 8 });

  /** The query function kaboo-workspace's SQL stores take. */
  readonly query = (text: string, values?: unknown[]) => this.pool.query(text, values as unknown[]).then(result => result.rows as Array<Record<string, unknown>>);

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
