import { gitHandler } from '@pgege/kaboo-workspace/artifacts';
import type { NextFunction, Request, Response } from 'express';
import { CommerceClient } from '../commerce.client';
import { ComputersService } from '../computers.service';
import { logLine } from '../logging';
import { TasksService } from '../tasks/tasks.service';
import { DesignsService } from './designs.service';

export const GIT_PREFIX = '/api/agent/workspace/git';

/**
 * Git over HTTP for computers: clone, fetch and push a design with the command's token as the password (git's
 * credential helper in the computer sends it). The token must belong to a running command in a chat of the design's
 * store, and pushing needs the person's right to change designs; the repository's own hook enforces the branch rules.
 */
export function designsGit(designs: DesignsService, computers: ComputersService, commerce: CommerceClient, tasks: TasksService): (req: Request, res: Response, next: NextFunction) => void {
  // Built on the first request: the designs service starts (and opens its store) after this is mounted.
  let handler: ReturnType<typeof gitHandler> | undefined;
  const make = () => gitHandler({
    artifacts: designs.artifacts,
    prefix: GIT_PREFIX,
    authorize: async ({ token, artifactId, write }) => {
      const owner = await computers.ready.resolveToken(token);
      if (!owner) return null;
      const store = owner.chat.split(':')[0];
      const design = await designs.store.getArtifact(artifactId);
      if (!design || design.owner !== store) return null;
      const person = await commerce.inspect(owner.actingFor);
      if (!person || (write && !person.canEditDesigns)) return null;
      return { user: `Assistant for ${person.name}`, context: { store, chat: owner.chat, actingFor: owner.actingFor, run: owner.run, toolCall: owner.toolCall } };
    },
    // The push returns at once: its checks and preview run as a task in the chat, whose result starts the assistant's
    // next turn. A second push of the same commit joins the running task.
    onPushed: async (push, pusher) => {
      const context = pusher.context as { store?: string; chat?: string; actingFor?: string; run?: string; toolCall?: string };
      void commerce
        .designActivity({
          store: String(context.store ?? ''),
          actingFor: String(context.actingFor ?? ''),
          run: String(context.run ?? ''),
          design: push.artifactId,
          action: 'pushed',
          changeRequest: push.changeRequest.number,
          title: push.changeRequest.title,
          commit: push.commit,
          failed: [],
        })
        .catch(error => logLine('warn', { context: 'designs', message: `Recording a push failed: ${String(error)}` }));
      logLine('info', { context: 'designs', event: 'design.pushed', message: `${push.changeRequest.branch} at ${push.commit.slice(0, 7)}` });
      const { task, joined } = await tasks.tasks.start(
        { chat: String(context.chat ?? ''), run: String(context.run ?? ''), toolCall: String(context.toolCall ?? ''), actingFor: String(context.actingFor ?? '') },
        {
          kind: 'checks',
          label: `Checking draft ${push.changeRequest.number} and building its preview`,
          key: `${push.artifactId}:${push.commit}`,
          subject: { store: String(context.store ?? ''), design: push.artifactId, changeRequest: String(push.changeRequest.number), commit: push.commit },
        },
        () => designs.checkPush(push),
      );
      return [
        `${joined ? 'Already checking' : 'Checking'} draft ${push.changeRequest.number} at ${push.commit.slice(0, 7)} and building its preview (task ${task.number}).`,
        'The result starts your next turn by itself: tell the person, then carry on or end your turn. Don\'t wait for it.',
      ];
    },
  });
  return (req, res, next) => {
    if (!req.path.startsWith(`${GIT_PREFIX}/`)) return next();
    handler ??= make();
    void handler(req, res, next).catch(error => {
      logLine('error', { context: 'designs', message: `git: ${String(error)}` });
      if (!res.headersSent) res.status(500).end('git failed');
    });
  };
}
