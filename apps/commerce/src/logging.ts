import { internal_getRequestContext, Logger, LogLevel, VendureLogger } from '@vendure/core';
import type { NextFunction, Request, Response } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { IS_DEV } from './environment';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const QUIET = /^\/(dashboard|media|health|api\/commerce\/health)(\/|$)/;

const requests = new AsyncLocalStorage<{ requestId: string }>();

function write(level: string, fields: Record<string, unknown>): void {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, service: 'commerce', ...requests.getStore(), ...fields })}\n`);
}

/**
 * A named event that alarms and dashboards count: on AWS a JSON line with `event` set, which a CloudWatch metric filter
 * matches (the alarms live only in infrastructure, so adding or removing one never touches this code); locally a
 * plain warning.
 */
export function logEvent(event: string, message: string, fields: Record<string, unknown> = {}): void {
    if (IS_DEV) {
        Logger.warn(`${message} (${event})`, 'Events');
        return;
    }
    write('warn', { context: 'Events', event, message, ...fields });
}

export class JsonLogger implements VendureLogger {
    constructor(private level: LogLevel = LogLevel.Info) {}

    error(message: string, context?: string, trace?: string) {
        if (this.level >= LogLevel.Error) write('error', { context, message, ...(trace ? { trace } : {}) });
    }

    warn(message: string, context?: string) {
        if (this.level >= LogLevel.Warn) write('warn', { context, message });
    }

    info(message: string, context?: string) {
        if (this.level >= LogLevel.Info) write('info', { context, message });
    }

    verbose(message: string, context?: string) {
        if (this.level >= LogLevel.Verbose) write('verbose', { context, message });
    }

    debug(message: string, context?: string) {
        if (this.level >= LogLevel.Debug) write('debug', { context, message });
    }
}

function requestContextOf(req: Request) {
    try {
        return internal_getRequestContext(req as Parameters<typeof internal_getRequestContext>[0]);
    } catch {
        return undefined;
    }
}

export function requestLog(req: Request, res: Response, next: NextFunction): void {
    const requestId = (req.header('x-request-id') ?? '').slice(0, 100) || randomUUID();
    res.setHeader('x-request-id', requestId);
    const started = process.hrtime.bigint();
    res.on('finish', () => {
        if (QUIET.test(req.path)) return;
        const ctx = requestContextOf(req);
        const session = ctx?.session;
        const actor = !session?.user
            ? undefined
            : session.authenticationStrategy === ASSISTANT_STRATEGY
              ? 'assistant'
              : ctx?.apiType === 'shop'
                ? 'shopper'
                : 'person';
        requests.run({ requestId }, () =>
            write(res.statusCode >= 500 ? 'error' : 'info', {
                context: 'http',
                message: `${req.method} ${req.path} ${res.statusCode}`,
                method: req.method,
                path: req.path,
                status: res.statusCode,
                durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n),
                store: ctx?.channel?.code,
                person: ctx?.activeUserId != null ? String(ctx.activeUserId) : undefined,
                actor,
                runId: req.header('x-endofszn-run-id') || undefined,
            }),
        );
    });
    requests.run({ requestId }, next);
}
