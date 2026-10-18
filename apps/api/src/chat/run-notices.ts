import { type BaseEvent, EventType, type RunErrorEvent } from '@ag-ui/client';
import { randomUUID } from 'node:crypto';
import { catchError, concatMap, from, type Observable, of, type OperatorFunction } from 'rxjs';

export const STOPPED = 'Stopped. Anything the assistant changed so far is kept.';

export function failedNotice(reason: string): string {
  const short = reason.split('\n')[0].trim().slice(0, 160) || 'something went wrong';
  return `The assistant stopped before it finished (${short}). Anything it changed so far is kept; send your message again to carry on.`;
}

export function isStop(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name;
  const message = typeof error === 'string' ? error : (error as { message?: unknown } | null)?.message;
  return name === 'AbortError' || (typeof message === 'string' && /operation was aborted/i.test(message));
}

function notice(text: string): BaseEvent[] {
  const messageId = randomUUID();
  return [
    { type: EventType.TEXT_MESSAGE_START, messageId, role: 'assistant' } as BaseEvent,
    { type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta: text } as BaseEvent,
    { type: EventType.TEXT_MESSAGE_END, messageId } as BaseEvent,
  ];
}

export function endWithNotice(): OperatorFunction<BaseEvent, BaseEvent> {
  return (events: Observable<BaseEvent>) =>
    events.pipe(
      concatMap(event => {
        if (event.type !== EventType.RUN_ERROR) return of(event);
        const message = (event as RunErrorEvent).message ?? '';
        return from([...notice(isStop(message) ? STOPPED : failedNotice(message)), event]);
      }),
      catchError((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        return from([...notice(isStop(error) ? STOPPED : failedNotice(reason)), { type: EventType.RUN_ERROR, message: isStop(error) ? 'Stopped' : reason } as BaseEvent]);
      }),
    );
}
