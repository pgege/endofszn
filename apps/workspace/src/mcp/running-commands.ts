/**
 * Commands that outlast a tool call. The gateway between the agent and this service gives a tool call about 55
 * seconds (AgentCore Gateway's invocation limit), but a `git push` waits for the checks and `npm ci` can take longer.
 * So a command still running at the deadline is left running and answered with a job number; the agent collects its
 * result with `job <number>`, which waits up to the same deadline again. Kept in this process's memory, per chat
 * (one workspace task serves every chat); a result nobody collects is dropped after an hour.
 */
export class RunningCommands<T> {
  private readonly jobs = new Map<string, { chat: string; settled: Promise<T>; value?: T; done: boolean; startedAt: number }>();
  private next = 1;

  constructor(private readonly deadlineMs: number) {}

  /** Waits for `work` up to the deadline: its value, or the job number to collect it with later. */
  async run(chat: string, work: Promise<T>): Promise<{ done: true; value: T } | { done: false; job: number }> {
    this.forgetOld();
    const job = this.next++;
    const entry = { chat, settled: work, done: false, startedAt: Date.now() } as { chat: string; settled: Promise<T>; value?: T; done: boolean; startedAt: number };
    this.jobs.set(String(job), entry);
    void work.then(value => Object.assign(entry, { value, done: true })).catch(() => Object.assign(entry, { done: true }));
    const outcome = await this.within(work);
    if (outcome.done) {
      this.jobs.delete(String(job));
      return outcome;
    }
    return { done: false, job };
  }

  /** A job's result once it has finished (waiting up to the deadline); `unknown` when this chat has no such job. */
  async collect(chat: string, job: number): Promise<{ done: true; value: T } | { done: false } | { unknown: true }> {
    const entry = this.jobs.get(String(job));
    if (!entry || entry.chat !== chat) return { unknown: true };
    const outcome = await this.within(entry.settled);
    if (outcome.done) this.jobs.delete(String(job));
    return outcome;
  }

  private within(work: Promise<T>): Promise<{ done: true; value: T } | { done: false }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<{ done: false }>(resolve => {
      timer = setTimeout(() => resolve({ done: false }), this.deadlineMs);
    });
    return Promise.race([work.then(value => ({ done: true as const, value })), deadline]).finally(() => clearTimeout(timer));
  }

  private forgetOld(): void {
    const hourAgo = Date.now() - 60 * 60_000;
    for (const [id, entry] of this.jobs) if (entry.done && entry.startedAt < hourAgo) this.jobs.delete(id);
  }
}
