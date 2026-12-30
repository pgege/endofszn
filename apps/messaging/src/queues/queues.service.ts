import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions, type JobsOptions, type Processor } from 'bullmq';
import { config } from '../config';
import { logLine } from '../logging';

/** The messaging queues. Jobs live in Redis, so they survive restarts and are shared by every task. */
export type QueueName = 'notify' | 'send' | 'digest' | 'domains' | 'maintenance';

/** BullMQ job ids can't contain ':' (its key separator); event ids often do. */
export const jobId = (value: string) => value.replace(/:/g, '-');

const connection: ConnectionOptions = { ...config.redis, maxRetriesPerRequest: null };
const PREFIX = 'messaging';

/** Retries with backoff for every job unless a queue says otherwise: about 2 hours in all. */
const DEFAULTS: JobsOptions = { attempts: 8, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 1000, removeOnFail: 5000 };

@Injectable()
export class QueuesService implements OnApplicationShutdown {
  private queues = new Map<QueueName, Queue>();
  private workers: Worker[] = [];

  queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection, prefix: PREFIX, defaultJobOptions: DEFAULTS });
      this.queues.set(name, queue);
    }
    return queue;
  }

  /** Adds a job; `jobId` makes adding the same work twice a no-op. */
  add<T>(name: QueueName, job: string, data: T, options: JobsOptions = {}) {
    return this.queue(name).add(job, data, options);
  }

  /** Runs a queue's jobs in this task. */
  work<T>(name: QueueName, processor: Processor<T>, concurrency = 5): void {
    const worker = new Worker<T>(name, processor, { connection, prefix: PREFIX, concurrency });
    worker.on('failed', (job, error) =>
      logLine(job && job.attemptsMade >= (job.opts.attempts ?? 1) ? 'error' : 'warn', { context: `queue:${name}`, message: `${job?.name ?? 'job'} ${job?.id ?? ''} failed (attempt ${job?.attemptsMade ?? '?'}): ${error.message}` }),
    );
    worker.on('error', error => logLine('warn', { context: `queue:${name}`, message: `Worker: ${error.message}` }));
    this.workers.push(worker);
  }

  /** A job repeated on a schedule (cron, UTC); replaces an earlier schedule with the same id. */
  async every(name: QueueName, id: string, pattern: string, data: Record<string, unknown> = {}): Promise<void> {
    await this.queue(name).upsertJobScheduler(id, { pattern, tz: 'UTC' }, { name: id, data, opts: { attempts: 3 } });
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled(this.workers.map(worker => worker.close()));
    await Promise.allSettled([...this.queues.values()].map(queue => queue.close()));
  }
}
