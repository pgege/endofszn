import type { ChangeResult } from '@endofszn/studio-contract';
import { Injectable, Logger } from '@nestjs/common';
import type { TerminalCaller } from '../access/commerce-access';
import { BrowserSessions } from '../browser/browser-sessions.service';
import { DesignService } from '../designs/design.service';
import { DraftService } from '../drafts/draft.service';
import { formatResult, splitArgs, summarize } from './output';
import { ownerOf } from './owner';
import { StudioCommands } from './studio-commands';

export interface TerminalAnswer {
  text: string;
  summary: string;
  result: ChangeResult | null;
  images: Buffer[];
}

const MAX_COMMAND_MS = 15 * 60_000;

@Injectable()
export class TerminalService {
  private readonly logger = new Logger(TerminalService.name);
  private readonly previews = new Set<string>();

  constructor(
    private readonly drafts: DraftService,
    private readonly studio: StudioCommands,
    private readonly designs: DesignService,
    private readonly browsers: BrowserSessions,
  ) {}

  async run(caller: TerminalCaller, command: string): Promise<TerminalAnswer> {
    const line = command.trim();
    if (/^studio(\s|$)/.test(line)) {
      const answer = await this.studio.run(caller, splitArgs(line).slice(1));
      return { images: [], ...answer, summary: summarize(line, answer.result) };
    }
    void this.openAgentPreview(caller);
    const outcome = await this.drafts.change(caller.designId, caller.store, caller.actor, { kind: 'command', command: line, timeoutMs: MAX_COMMAND_MS }, { owner: ownerOf(caller), ownerTtlMs: 20 * 60_000, diagnose: true });
    return { text: formatResult(outcome.result), summary: summarize(line, outcome.result), result: outcome.result, images: [] };
  }

  private async openAgentPreview(caller: TerminalCaller): Promise<void> {
    if (this.previews.has(caller.designId)) return;
    this.previews.add(caller.designId);
    try {
      const { design, draft } = await this.designs.get(caller.designId, caller.store);
      await this.browsers.openAgentPreview(design, draft);
    } catch (error) {
      this.previews.delete(caller.designId);
      this.logger.warn(`The agent's preview of ${caller.designId} didn't open: ${String(error)}`);
    }
  }
}
