import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { BusyError } from '../drafts/writers.service';
import { OutOfSyncError } from '../drafts/draft.service';
import { SandboxError } from '../drafts/sync-result';
import { logLine } from '../logging';
import { TemplateMissingError } from '../templates/template.service';
import { StaleDraftError } from '../versions/version-store.service';
import { ToolchainError } from '../workspaces/toolchain.service';

@Catch()
export class StudioErrorsFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof HttpException) {
      const body = error.getResponse();
      response.status(error.getStatus()).json(typeof body === 'string' ? { statusCode: error.getStatus(), message: body } : body);
      return;
    }
    const [status, code] =
      error instanceof BusyError
        ? [409, 'BUSY']
        : error instanceof StaleDraftError
          ? [409, 'STALE']
          : error instanceof OutOfSyncError || error instanceof SandboxError
            ? [503, 'WORKSPACE']
            : error instanceof ToolchainError
              ? [502, 'TOOLCHAIN']
              : error instanceof TemplateMissingError
                ? [503, 'TEMPLATE']
                : [500, 'INTERNAL'];
    if (status === 500) logLine('error', { context: 'studio', message: `Unhandled error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}` });
    response.status(status).json({ statusCode: status, code, message: status === 500 ? 'The studio hit an unexpected error.' : (error as Error).message });
  }
}
