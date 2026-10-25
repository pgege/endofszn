import { Injectable, type Provider } from '@nestjs/common';
import { CheckPack, type CheckOutcome, EventSink, type Site, SiteDirectory } from '../../engine/ports';

const dataUrl = process.env.LAB_DATA_URL ?? 'http://localhost:4100';
const siteUrl = process.env.LAB_UI_URL ?? 'http://localhost:3100';

@Injectable()
class LabSites extends SiteDirectory {
  async site(store: string): Promise<Site> {
    return { code: store, name: 'Kaboo lab', url: siteUrl };
  }

  async buildEnv(store: string, design: string): Promise<Record<string, string>> {
    return { KABOO_STORE: store, KABOO_DESIGN: design, KABOO_DATA_URL: dataUrl };
  }

  async previewConfig(store: string, design: string): Promise<Record<string, unknown>> {
    return { store, design, dataUrl, assetOrigin: dataUrl };
  }
}

@Injectable()
class LabEvents extends EventSink {
  async version(): Promise<void> {
    return;
  }

  async live(): Promise<void> {
    return;
  }
}

@Injectable()
class NoChecks extends CheckPack {
  async run(): Promise<CheckOutcome[]> {
    return [];
  }
}

export const labHost: Provider[] = [
  { provide: SiteDirectory, useClass: LabSites },
  { provide: EventSink, useClass: LabEvents },
  { provide: CheckPack, useClass: NoChecks },
];
