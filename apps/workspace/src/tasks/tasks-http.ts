import { tasksHandler } from '@pgege/kaboo-workspace/server';
import type { NextFunction, Request, Response } from 'express';
import { ComputersService } from '../computers.service';
import { logLine } from '../logging';

/** Where `tasks` in a computer reaches the service (beside git: `<prefix>/tasks`). */
export const TASKS_PREFIX = '/api/agent/workspace';

/**
 * `tasks start`, `tasks`, `tasks output --json` and `tasks stop` from computers, each with its command's token: the
 * token decides the chat, and a started command is checked and approved like any other.
 */
export function computerTasks(computers: ComputersService): (req: Request, res: Response, next: NextFunction) => void {
  // Built on the first request: the computers start after this is mounted.
  let handler: ReturnType<typeof tasksHandler> | undefined;
  return (req, res, next) => {
    if (!/^\/tasks(\/|$)/.test(req.path)) return next();
    handler ??= tasksHandler(computers.ready);
    void handler(req, res, next).catch(error => {
      logLine('error', { context: 'tasks', message: `tasks: ${String(error)}` });
      if (!res.headersSent) res.status(500).json({ error: 'tasks failed' });
    });
  };
}
