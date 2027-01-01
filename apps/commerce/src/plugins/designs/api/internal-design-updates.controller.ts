import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  Channel,
  EventBus,
  RequestContextService,
  TransactionalConnection,
} from '@vendure/core';
import { matchesInternalKey } from '../../assistant/internal-key';
import { DesignsUpdatedEvent } from '../designs.events';

const CHANGES = new Set(['preview', 'checks']);

/**
 * The workspace service reports a change the design pages show for a store: a preview build finished (ready or
 * failed), or a draft's checks started or finished. The store's open dashboards hear it as a design update and ask again.
 */
@Controller('internal/designs/updated')
export class InternalDesignUpdatesController {
  constructor(
    private connection: TransactionalConnection,
    private requestContexts: RequestContextService,
    private eventBus: EventBus,
  ) {}

  @Post()
  @HttpCode(200)
  async updated(
    @Headers('x-internal-key') key: string | undefined,
    @Body() body: { store?: unknown; change?: unknown },
  ) {
    if (!matchesInternalKey(key))
      throw new UnauthorizedException('Unknown caller');
    const change = typeof body.change === 'string' && CHANGES.has(body.change) ? (body.change as 'preview' | 'checks') : null;
    if (!change) throw new BadRequestException('change must be preview or checks');
    const code = typeof body.store === 'string' ? body.store : '';
    const store = code
      ? await this.connection.rawConnection
          .getRepository(Channel)
          .findOne({ where: { code } })
      : null;
    if (!store) throw new BadRequestException(`There is no store ${code}`);
    await this.eventBus.publish(
      new DesignsUpdatedEvent(
        await this.requestContexts.create({
          apiType: 'admin',
          channelOrToken: store,
        }),
        store,
        change,
      ),
    );
    return { reported: true };
  }
}
