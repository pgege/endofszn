import type { Diagnostic } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { shellQuote } from '../workspaces/workspace';
import type { OpenSession } from '../workspaces/workspace.service';

const LINTABLE = /^app\/.*\.(tsx?|jsx?|mjs)$/;
const ROUTE_SHAPE = /^app\/(routes\.ts|root\.tsx|routes\/)/;
const TS_LINE = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.+)$/;

export function parseDiagnostics(stdout: string): { types: Diagnostic[]; lint: Diagnostic[] } {
  const root = (stdout.match(/@@PWD@@(.*)\n/)?.[1] ?? '').trim();
  const typesText = stdout.split('@@TYPES@@')[1]?.split('@@LINT@@')[0] ?? '';
  const lintText = stdout.split('@@LINT@@')[1] ?? '[]';
  const types: Diagnostic[] = [];
  for (const line of typesText.split('\n')) {
    const match = line.trim().match(TS_LINE);
    if (match) types.push({ file: match[1], line: Number(match[2]), column: Number(match[3]), rule: match[4], message: match[5] });
  }
  const lint: Diagnostic[] = [];
  try {
    const reports = JSON.parse(lintText.slice(lintText.indexOf('['))) as Array<{ filePath: string; messages: Array<{ ruleId: string | null; severity: number; message: string; line?: number; column?: number }> }>;
    for (const report of reports) {
      const file = root && report.filePath.startsWith(`${root}/`) ? report.filePath.slice(root.length + 1) : report.filePath;
      for (const message of report.messages) {
        if (message.severity === 2) lint.push({ file, line: message.line ?? null, column: message.column ?? null, rule: message.ruleId, message: message.message });
      }
    }
  } catch {
    if (lintText.trim() && lintText.trim() !== '[]') lint.push({ file: '', line: null, column: null, rule: null, message: `ESLint could not run: ${lintText.trim().slice(0, 300)}` });
  }
  return { types, lint };
}

@Injectable()
export class QualityGate {
  async afterChange(session: OpenSession, changed: string[], deleted: string[] = []): Promise<{ types: Diagnostic[]; lint: Diagnostic[] }> {
    const lintable = changed.filter(file => LINTABLE.test(file));
    const typegen = [...changed, ...deleted].some(file => ROUTE_SHAPE.test(file)) ? 'npx --no-install react-router typegen > /dev/null 2>&1' : '[ -d .react-router/types ] || npx --no-install react-router typegen > /dev/null 2>&1';
    const script = [
      'echo "@@PWD@@$(pwd)"',
      typegen,
      'npx --no-install tsc --noEmit --pretty false > .studio/state/types.txt 2>&1',
      lintable.length ? `npx --no-install eslint --format json ${lintable.map(shellQuote).join(' ')} > .studio/state/lint.json 2>/dev/null` : 'echo "[]" > .studio/state/lint.json',
      'echo "@@TYPES@@"',
      'head -c 200000 .studio/state/types.txt',
      'echo "@@LINT@@"',
      'cat .studio/state/lint.json',
    ].join('\n');
    const output = await session.workspace.exec(script, 300_000);
    return parseDiagnostics(output.stdout);
  }
}
