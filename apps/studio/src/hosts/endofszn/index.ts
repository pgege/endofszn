import type { Provider } from '@nestjs/common';
import { CheckPack, EventSink, HostAccess, SiteDirectory } from '../../engine/ports';
import { CommerceAccess } from './commerce-access';
import { CommerceClient } from './commerce.client';
import { CommerceEvents } from './events';
import { KitChecks } from './kit-checks';
import { CommerceSiteDirectory } from './site-directory';

export const endofsznHost: Provider[] = [
  CommerceClient,
  { provide: SiteDirectory, useClass: CommerceSiteDirectory },
  { provide: EventSink, useClass: CommerceEvents },
  { provide: HostAccess, useClass: CommerceAccess },
  { provide: CheckPack, useClass: KitChecks },
];
