import type { ChangeResult } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import type { TerminalCaller } from '../access/commerce-access';
import { DraftService } from '../drafts/draft.service';
import { formatResult, splitArgs, summarize } from './output';
import { StudioCommands } from './studio-commands';

export interface TerminalAnswer {
  text: string;
  summary: string;
  result: ChangeResult | null;
}

const MAX_COMMAND_MS = 15 * 60_000;

export function ownerOf(caller: TerminalCaller): string {
  return caller.actor.runId ? `run:${caller.actor.runId}` : `chat:${caller.actor.chatId ?? caller.actor.personId ?? 'builder'}`;
}

@Injectable()
export class TerminalService {
  constructor(
    private readonly drafts: DraftService,
    private readonly studio: StudioCommands,
  ) {}

  async run(caller: TerminalCaller, command: string): Promise<TerminalAnswer> {
    const line = command.trim();
    if (/^studio(\s|$)/.test(line)) {
      const answer = await this.studio.run(caller, splitArgs(line).slice(1));
      return { ...answer, summary: summarize(line, answer.result) };
    }
    const outcome = await this.drafts.change(caller.designId, caller.store, caller.actor, { kind: 'command', command: line, timeoutMs: MAX_COMMAND_MS }, { owner: ownerOf(caller), ownerTtlMs: 20 * 60_000, diagnose: true });
    return { text: formatResult(outcome.result), summary: summarize(line, outcome.result), result: outcome.result };
  }
}
