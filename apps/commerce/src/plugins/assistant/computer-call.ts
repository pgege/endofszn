import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * What commerce's computer endpoint tells its own Admin API about a call from an agent's computer: the script run
 * it belongs to and whether that run may change the store. Signed with the internal key, so only commerce itself can
 * set it: the Admin API trusts it only when the signature checks.
 */
export interface ComputerCall {
  scriptRun: string;
  toolCall: string;
  mayChange: boolean;
}

export const COMPUTER_CALL_HEADER = 'x-endofszn-computer-call';

function sign(payload: string): string {
  return createHmac('sha256', process.env.COMMERCE_INTERNAL_KEY ?? '').update(payload).digest('base64url');
}

export function signComputerCall(call: ComputerCall): string {
  const payload = Buffer.from(JSON.stringify(call)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

/** The call, when the header is present and its signature checks; null otherwise. */
export function readComputerCall(header: string | undefined): ComputerCall | null {
  if (!header || !process.env.COMMERCE_INTERNAL_KEY) return null;
  const [payload, signature] = header.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const call = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ComputerCall;
    return typeof call.scriptRun === 'string' && typeof call.mayChange === 'boolean' ? call : null;
  } catch {
    return null;
  }
}
