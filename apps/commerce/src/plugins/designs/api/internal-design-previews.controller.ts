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
import { DesignPreviewBuiltEvent } from '../designs.events';

/**
 * The workspace service reports that a preview build finished for a store (ready or failed): the store's open
 * dashboards hear it as a design update and their design pages ask again for the preview they show.
 */
@Controller('internal/designs/previews')
export class InternalDesignPreviewsController {
  constructor(
    private connection: TransactionalConnection,
    private requestContexts: RequestContextService,
    private eventBus: EventBus,
  ) {}

  @Post()
  @HttpCode(200)
  async built(
    @Headers('x-internal-key') key: string | undefined,
    @Body() body: { store?: unknown },
  ) {
    if (!matchesInternalKey(key))
      throw new UnauthorizedException('Unknown caller');
    const code = typeof body.store === 'string' ? body.store : '';
    const store = code
      ? await this.connection.rawConnection
          .getRepository(Channel)
          .findOne({ where: { code } })
      : null;
    if (!store) throw new BadRequestException(`There is no store ${code}`);
    await this.eventBus.publish(
      new DesignPreviewBuiltEvent(
        await this.requestContexts.create({
          apiType: 'admin',
          channelOrToken: store,
        }),
        store,
      ),
    );
    return { reported: true };
  }
}
