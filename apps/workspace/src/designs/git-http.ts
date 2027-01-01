import { describeChecks, gitHandler } from '@pgege/kaboo-workspace/artifacts';
import type { NextFunction, Request, Response } from 'express';
import { CommerceClient } from '../commerce.client';
import { ComputersService } from '../computers.service';
import { logLine } from '../logging';
import { DesignsService } from './designs.service';

export const GIT_PREFIX = '/api/agent/workspace/git';

/**
 * Git over HTTP for computers: clone, fetch and push a design with the command's token as the password (git's
 * credential helper in the computer sends it). The token must belong to a running command in a chat of the design's
 * store, and pushing needs the person's right to change designs; the repository's own hook enforces the branch rules.
 */
export function designsGit(designs: DesignsService, computers: ComputersService, commerce: CommerceClient): (req: Request, res: Response, next: NextFunction) => void {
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
      return { user: `Assistant for ${person.name}`, context: { store, actingFor: owner.actingFor, run: owner.run, toolCall: owner.toolCall } };
    },
    // git push prints this when the push's checks and preview are done.
    describePush: async result => {
      const artifact = await designs.store.getArtifact(result.changeRequest.artifactId);
      // The preview's own state, with why when its build failed (the checks can pass while the preview build fails).
      const preview = artifact ? await designs.previewOf(artifact.owner, artifact.id, result.commit, false).catch(() => null) : null;
      const line =
        preview?.status === 'ready'
          ? `preview  ${preview.url}`
          : preview?.status === 'failed'
            ? `preview  failed to build:\n${(preview.problem ?? '').split('\n').slice(0, 12).map(text => `  ${text}`).join('\n')}`
            : preview?.status === 'building'
              ? 'preview  still building (eos designs screenshot waits for it)'
              : 'preview  not built';
      return [...describeChecks(result), line];
    },
    onPushed: (result, pusher) => {
      // The activity log and the dashboard's live updates (an open design page shows the new push).
      void commerce
        .designActivity({
          store: String(pusher.context.store ?? ''),
          actingFor: String(pusher.context.actingFor ?? ''),
          run: String(pusher.context.run ?? ''),
          design: result.changeRequest.artifactId,
          action: 'pushed',
          changeRequest: result.changeRequest.number,
          title: result.changeRequest.title,
          commit: result.commit,
          failed: result.checks.filter(item => item.status === 'failed').map(item => item.name),
        })
        .catch(error => logLine('warn', { context: 'designs', message: `Recording a push failed: ${String(error)}` }));
      if (result) logLine('info', { context: 'designs', event: 'design.pushed', message: `${result.changeRequest.branch} at ${result.commit.slice(0, 7)}`, checks: result.checks.map(item => `${item.name}:${item.status}`).join(' ') });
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
