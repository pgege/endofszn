import type { TerminalCaller } from '../access/commerce-access';

export function ownerOf(caller: TerminalCaller): string {
  return caller.actor.runId ? `run:${caller.actor.runId}` : `chat:${caller.actor.chatId ?? caller.actor.personId ?? 'builder'}`;
}
