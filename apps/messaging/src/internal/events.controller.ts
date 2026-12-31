import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { EventsService } from '../pipeline/events.service';
import { checkInternalKey } from './caller';

/** Events from commerce's outbox, the api, the workspace service and the Cognito Lambda, behind the internal key. */
@Controller('internal/events')
export class EventsController {
  constructor(private events: EventsService) {}

  @Post()
  @HttpCode(202)
  receive(@Headers('x-internal-key') key: string | undefined, @Body() body: unknown) {
    checkInternalKey(key);
    return this.events.ingest(body);
  }
}
