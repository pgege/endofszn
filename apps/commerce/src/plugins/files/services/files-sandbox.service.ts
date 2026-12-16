import { Injectable, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ID, Logger, ProcessContext, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { randomUUID } from 'node:crypto';
import { IsNull, LessThan, MoreThan } from 'typeorm';
import { AssistantFile } from '../../assistant/entities/assistant-file.entity';
import { AssistantFileService, assistantFileView, ChatOwner, sandboxName } from '../../assistant/services/assistant-file.service';
import { FilesRun } from '../entities/files-run.entity';
import { FilesSession } from '../entities/files-session.entity';
import { SandboxProvider } from '../providers/sandbox-provider';
import { SandboxRouter } from '../providers/router';

const LOG = 'FilesSandbox';
const IDLE_MS = 15 * 60 * 1000;
const LONGEST_MS = 60 * 60 * 1000;
// Under the MCP endpoint's 55-second limit on a call, with room to copy files in and out.
const COMMAND_SECONDS = 45;
const MAX_ANSWER = 20_000;
const MAX_OUTPUTS = 100;
const MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
const MAX_OUTPUT_TOTAL = 1024 * 1024 * 1024;
const perStore = () => Number(process.env.FILES_SANDBOXES_PER_STORE || 2);
const runsPerDay = () => Number(process.env.FILES_RUNS_PER_STORE_PER_DAY || 300);
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

/** The start and end of a long answer, so a command that prints too much still shows how it began and ended. */
function cut(text: string): string {
    if (text.length <= MAX_ANSWER) return text;
    const half = MAX_ANSWER / 2;
    return `${text.slice(0, half)}\n… (${text.length - MAX_ANSWER} characters left out: print less, or write to work/ and read parts) …\n${text.slice(-half)}`;
}

/**
 * The chat's files sandbox (files_run): a shell with Python and document tools on a machine with no access to the
 * store, holding this chat's files under files/. Commands run in its working folder; work/ keeps anything between
 * calls; whatever is written to output/ comes back as chat files. Files move with short-lived signed URLs (S3 on AWS),
 * never through the agent.
 */
@Injectable()
export class FilesSandboxService implements OnApplicationBootstrap, OnApplicationShutdown {
    private readonly locks = new Map<string, Promise<unknown>>();
    private sweeper?: NodeJS.Timeout;

    constructor(
        private connection: TransactionalConnection,
        private router: SandboxRouter,
        private files: AssistantFileService,
        private processContext: ProcessContext,
    ) {}

    onApplicationBootstrap() {
        if (this.processContext.isServer) {
            this.sweeper = setInterval(() => void this.sweep().catch(error => Logger.warn(`Closing idle sandboxes failed: ${String(error)}`, LOG)), 60_000);
            this.sweeper.unref();
        }
    }

    onApplicationShutdown() {
        if (this.sweeper) clearInterval(this.sweeper);
    }

    async run(ctx: RequestContext, command: string, conversation?: string | null) {
        const text = command?.trim() ?? '';
        if (!text || text.length > 50_000) throw new UserInputError('A command is 1 to 50,000 characters');
        const owner = await this.files.ownerFor(ctx, conversation);
        const provider = this.router.sandbox();
        if (!provider) throw new UserInputError("The files sandbox isn't set up on this platform");
        const runs = this.connection.rawConnection.getRepository(FilesRun);
        const used = await runs.count({ where: { channelId: owner.channelId, createdAt: MoreThan(new Date(Date.now() - 24 * 3600 * 1000)) } });
        if (used >= runsPerDay()) throw new UserInputError(`This store has used its ${runsPerDay()} file commands for today. It can run more tomorrow.`);
        const key = owner.conversation;
        const before = this.locks.get(key) ?? Promise.resolve();
        const work = before
            .catch(() => undefined)
            .then(async () => {
                const session = await this.session(owner, provider);
                const started = Date.now();
                await this.copyIn(owner, session, provider);
                const script = Buffer.from(text).toString('base64');
                const result = await provider.exec(
                    session.sandboxId,
                    `cd "$HOME" && mkdir -p files work output && echo ${script} | base64 -d > .command.sh && timeout ${COMMAND_SECONDS} bash .command.sh`,
                );
                const outputs = await this.copyOut(owner, session, provider);
                session.lastUsedAt = new Date();
                await this.repository().save(session);
                await runs.save(new FilesRun({ channelId: owner.channelId, exitCode: result.exitCode, ms: Date.now() - started }));
                const timedOut = result.exitCode === 124;
                return {
                    exitCode: result.exitCode,
                    output: cut(
                        [result.stdout.trimEnd(), result.stderr.trim() ? `[stderr]\n${result.stderr.trimEnd()}` : '', timedOut ? `[stopped after ${COMMAND_SECONDS} seconds]` : '']
                            .filter(Boolean)
                            .join('\n'),
                    ),
                    files: outputs.map(assistantFileView),
                };
            });
        this.locks.set(key, work);
        try {
            return await work;
        } finally {
            if (this.locks.get(key) === work) this.locks.delete(key);
        }
    }

    /** Closes sandboxes idle for 15 minutes or open for an hour, for one store or all. */
    async sweep(channelId?: ID): Promise<void> {
        const now = Date.now();
        const stale = await this.repository().find({
            where: [
                { ...(channelId ? { channelId } : {}), closedAt: IsNull(), lastUsedAt: LessThan(new Date(now - IDLE_MS)) },
                { ...(channelId ? { channelId } : {}), closedAt: IsNull(), createdAt: LessThan(new Date(now - LONGEST_MS)) },
            ],
        });
        await Promise.all(stale.map(session => this.end(session)));
    }

    private repository() {
        return this.connection.rawConnection.getRepository(FilesSession);
    }

    private async session(owner: ChatOwner, provider: SandboxProvider): Promise<FilesSession> {
        const open = await this.repository().findOne({ where: { conversation: owner.conversation, channelId: owner.channelId, userId: owner.userId, closedAt: IsNull() } });
        if (open && open.provider === provider.name && Date.now() - open.createdAt.getTime() < LONGEST_MS && (await provider.alive(open.sandboxId))) return open;
        if (open) await this.end(open);
        await this.sweep(owner.channelId);
        // At the store's limit, close the least recently used sandbox that isn't running a command: it's cheap to start
        // again (the chat's files are copied back in). Refuse only when every one is busy right now.
        const inUse = await this.repository().find({ where: { channelId: owner.channelId, closedAt: IsNull() }, order: { lastUsedAt: 'ASC' } });
        for (const other of inUse) {
            if (inUse.length - inUse.indexOf(other) < perStore()) break;
            if (this.locks.has(other.conversation)) continue;
            await this.end(other);
        }
        const count = await this.repository().count({ where: { channelId: owner.channelId, closedAt: IsNull() } });
        if (count >= perStore()) {
            throw new UserInputError(`This store's ${count} files sandboxes are all running commands in other chats. Try again in a minute.`);
        }
        const sandboxId = await provider.start(`endofszn-files-${String(owner.channelId)}-${Date.now()}`, LONGEST_MS / 1000);
        return this.repository().save(
            new FilesSession({ channelId: owner.channelId, userId: owner.userId, conversation: owner.conversation, provider: provider.name, sandboxId, synced: {}, lastUsedAt: new Date(), closedAt: null }),
        );
    }

    /** Copies the chat's files not yet in the sandbox to files/<name>, with signed URLs. */
    private async copyIn(owner: ChatOwner, session: FilesSession, provider: SandboxProvider): Promise<void> {
        const files = (await this.files.chatFiles(owner)).filter(file => !session.synced[String(file.id)]);
        if (!files.length) return;
        const taken = new Set(Object.values(session.synced));
        const transfer = this.files.transfer();
        const steps: string[] = [];
        for (const file of files) {
            let name = sandboxName(file);
            if (taken.has(name)) name = name.replace(/(\.[^.]*)?$/, ` (${String(file.id)})$1`);
            taken.add(name);
            steps.push(`curl -sSfL --retry 2 -o ${quote(`files/${name}`)} ${quote(await transfer.getUrl(file.storageKey))}`);
            session.synced[String(file.id)] = name;
        }
        const result = await provider.exec(session.sandboxId, `cd "$HOME" && mkdir -p files work output && ${steps.join(' && ')}`);
        if (result.exitCode !== 0) {
            for (const file of files) delete session.synced[String(file.id)];
            Logger.warn(`Copying chat files into sandbox ${session.sandboxId} failed: ${result.stderr.slice(0, 300)}`, LOG);
            throw new UserInputError("The chat's files couldn't be copied into the sandbox. Try again.");
        }
    }

    /**
     * Uploads what the command wrote to output/ as chat files, all in one sandbox call (up to 100 files and 1 GB a
     * command), and moves each to files/, where the next command finds it. What's left over stays in output/ for the
     * next command.
     */
    private async copyOut(owner: ChatOwner, session: FilesSession, provider: SandboxProvider): Promise<AssistantFile[]> {
        const listing = await provider.exec(session.sandboxId, `cd "$HOME" && mkdir -p output && find output -maxdepth 1 -type f -printf '%s\\t%f\\n' | sort -k2`);
        const found = listing.stdout
            .split('\n')
            .map(line => line.split('\t'))
            .filter(([size, name]) => name && Number(size) > 0 && Number(size) <= MAX_OUTPUT_BYTES)
            .map(([size, name]) => ({ size: Number(size), name }));
        const chosen: typeof found = [];
        let total = 0;
        for (const file of found) {
            if (chosen.length >= MAX_OUTPUTS || total + file.size > MAX_OUTPUT_TOTAL) break;
            chosen.push(file);
            total += file.size;
        }
        if (!chosen.length) return [];
        const transfer = this.files.transfer();
        const planned = await Promise.all(
            chosen.map(async file => {
                const storageKey = `assistant-files/${randomUUID()}`;
                return { ...file, storageKey, url: await transfer.putUrl(storageKey, '') };
            }),
        );
        // One call: each upload prints "ok <index>" when it worked, so one failure doesn't stop the rest.
        const script = planned.map((file, index) => `curl -sSf -X PUT -T ${quote(`output/${file.name}`)} ${quote(file.url)} > /dev/null && echo "ok ${index}"`).join('\n');
        const upload = await provider.exec(session.sandboxId, `cd "$HOME" && echo ${Buffer.from(script).toString('base64')} | base64 -d > .upload.sh && bash .upload.sh`);
        const uploaded = new Set(
            upload.stdout
                .split('\n')
                .map(line => line.match(/^ok (\d+)$/)?.[1])
                .filter((index): index is string => index !== undefined)
                .map(Number),
        );
        if (uploaded.size < planned.length) {
            Logger.warn(`Uploading ${planned.length - uploaded.size} of ${planned.length} outputs from sandbox ${session.sandboxId} failed: ${upload.stderr.slice(0, 300)}`, LOG);
        }
        const kept: AssistantFile[] = [];
        const moves: string[] = [];
        const taken = new Set(Object.values(session.synced));
        for (const [index, file] of planned.entries()) {
            if (!uploaded.has(index)) continue;
            const saved = await this.files.keepOutput(owner, { name: file.name, size: file.size, storageKey: file.storageKey });
            kept.push(saved);
            let name = sandboxName(saved);
            if (taken.has(name)) name = name.replace(/(\.[^.]*)?$/, ` (${String(saved.id)})$1`);
            taken.add(name);
            session.synced[String(saved.id)] = name;
            moves.push(`mv -f ${quote(`output/${file.name}`)} ${quote(`files/${name}`)}`);
        }
        if (moves.length) {
            const script2 = moves.join('\n');
            await provider.exec(session.sandboxId, `cd "$HOME" && mkdir -p files && echo ${Buffer.from(script2).toString('base64')} | base64 -d > .move.sh && bash .move.sh`);
        }
        return kept;
    }

    private async end(session: FilesSession): Promise<void> {
        const provider = this.router.sandbox();
        if (provider?.name === session.provider) await provider.stop(session.sandboxId).catch(() => undefined);
        session.closedAt = new Date();
        await this.repository().save(session);
    }
}
