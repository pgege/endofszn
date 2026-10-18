import type { PreviewAck } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import type { Design, Draft } from '@prisma/client';
import type { SyncResult } from '../drafts/sync-result';

@Injectable()
export class PreviewService {
  async publish(_design: Design, _draft: Draft, _tree: string, _sync: SyncResult): Promise<PreviewAck | null> {
    return null;
  }
}
