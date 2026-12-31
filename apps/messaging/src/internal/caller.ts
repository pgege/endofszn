import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { config } from '../config';

/** Who is calling, as commerce vouched for it with the internal key. */
export interface Caller {
  /** The store's channel code; empty for platform settings. */
  store: string;
  person: { userId: string; name: string; role: 'owner' | 'staff' | null; platformAdmin: boolean };
  /** Set when the assistant made the call, for the activity log. */
  assistantRun: string | null;
}

/** Checks the shared internal key in constant time. */
export function checkInternalKey(given: string | undefined): void {
  const expected = Buffer.from(config.internalKey);
  const actual = Buffer.from(given ?? '');
  if (!config.internalKey || expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new UnauthorizedException('Not an internal caller');
}

/** Reads the caller from commerce's headers after checking the key. */
export function callerFrom(headers: Record<string, string | string[] | undefined>): Caller {
  const header = (name: string) => {
    const value = headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  checkInternalKey(header('x-internal-key'));
  const encoded = header('x-messaging-person');
  if (!encoded) throw new UnauthorizedException('No person');
  let person: Caller['person'];
  try {
    person = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new UnauthorizedException('Unreadable person');
  }
  if (!person?.userId) throw new UnauthorizedException('No person');
  return { store: header('x-messaging-store') ?? '', person: { ...person, platformAdmin: Boolean(person.platformAdmin) }, assistantRun: header('x-messaging-assistant-run') ?? null };
}

/** The store every store field works in; refuses a call with none. */
export function storeOf(caller: Caller): string {
  if (!caller.store) throw new ForbiddenException('Select a store first');
  return caller.store;
}

export function requirePlatformAdmin(caller: Caller): void {
  if (!caller.person.platformAdmin) throw new ForbiddenException('Only platform admins can change this');
}
