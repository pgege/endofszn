import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, Post, Query, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { ComputersService } from '../computers.service';
import { config } from '../config';
import { TasksService } from '../tasks/tasks.service';

/** For the other services, behind the shared internal key. */
@Controller('internal/workspace')
export class InternalWorkspaceController {
  constructor(
    private computers: ComputersService,
    private background: TasksService,
  ) {}

  /**
   * A chat's background tasks (`chat` is `<store>:<conversation>`), newest first: for commerce's status line and the
   * api's note to the assistant of what's still running.
   */
  @Get('tasks')
  async tasks(@Headers('x-internal-key') key: string | undefined, @Query('chat') chat: string | undefined, @Query('running') running: string | undefined) {
    this.check(key);
    if (!chat || !chat.includes(':')) throw new BadRequestException('chat is required');
    const tasks = await this.background.tasks.list(chat, { running: running === '1' });
    return {
      tasks: tasks.map(task => ({
        number: task.number,
        kind: task.kind,
        label: task.label,
        status: task.status,
        ...(task.summary ? { summary: task.summary } : {}),
        startedAt: task.createdAt.toISOString(),
        ...(task.finishedAt ? { finishedAt: task.finishedAt.toISOString() } : {}),
      })),
    };
  }

  /** The skills service's checks: the commands computers have, to check the ones skills tell the agent to run. */
  @Get('manifest')
  manifest(@Headers('x-internal-key') key: string | undefined) {
    this.check(key);
    const manifest = this.computers.commands;
    if (!manifest) throw new ServiceUnavailableException('The command list is still being built');
    return manifest;
  }

  /** Commerce: whose call a command token carries (while its command runs), and whether it may change the store. */
  @Post('tokens/resolve')
  @HttpCode(200)
  async resolve(@Headers('x-internal-key') key: string | undefined, @Body() body: { token?: unknown }) {
    this.check(key);
    if (typeof body.token !== 'string' || !body.token) throw new BadRequestException('token is required');
    const owner = await this.computers.ready.resolveToken(body.token);
    if (!owner) throw new NotFoundException('No running command has this token');
    return owner;
  }

  /** The api: the person's decision on a script run's approval card. */
  @Post('approvals/:id/decision')
  @HttpCode(200)
  async decide(@Headers('x-internal-key') key: string | undefined, @Param('id') id: string, @Body() body: { conversation?: unknown; decision?: unknown; scope?: unknown; reason?: unknown }) {
    this.check(key);
    // The api checked the conversation belongs to the person deciding; the approval must be that conversation's.
    const approval = await this.computers.ready.approvals.get(id);
    if (!approval) throw new NotFoundException(`No approval ${id}`);
    if (typeof body.conversation !== 'string' || !approval.chat.endsWith(`:${body.conversation}`)) {
      throw new ForbiddenException('This approval belongs to another conversation');
    }
    const approved = body.decision === 'approved';
    // kaboo-runtime's decisions: denied, skipped (a Skip, or a new message sent instead) and expired all decline.
    if (!approved && !['declined', 'cancelled', 'denied', 'skipped', 'expired'].includes(String(body.decision))) {
      throw new BadRequestException('decision is approved, declined, denied, skipped, expired or cancelled');
    }
    const decided = await this.computers.ready.approvals.decide(id, approved ? 'approved' : 'declined', {
      reach: body.scope === 'thread' ? 'thread' : 'once',
      message: typeof body.reason === 'string' ? body.reason.slice(0, 1000) : undefined,
    });
    return { id: decided.id, decision: decided.decision, reach: decided.reach };
  }

  /**
   * The api, when the person stops the chat (`chat` is `<store>:<conversation>`): every task of it ends, checks and
   * previews included, its commands are stopped with their tokens revoked, and none of those ends starts a turn.
   */
  @Post('chats/:chat/stop')
  @HttpCode(200)
  async stopChat(@Headers('x-internal-key') key: string | undefined, @Param('chat') chat: string) {
    this.check(key);
    if (!chat.includes(':')) throw new BadRequestException('chat is <store>:<conversation>');
    const workspace = this.computers.ready;
    const stopped = await this.background.stopChat(chat, target => workspace.stopChat(target));
    return { stopped: stopped.map(task => task.number) };
  }

  private check(key: string | undefined): void {
    const given = Buffer.from(key ?? '');
    const expected = Buffer.from(config.internalKey);
    if (!config.internalKey || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException('Unknown caller');
  }
}
