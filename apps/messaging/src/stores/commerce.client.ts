import { Injectable } from '@nestjs/common';
import type { EmailBrand } from '@endofszn/email';
import { config } from '../config';

export interface TeamMember {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | 'staff';
}

/** What messaging needs to know about a store to send as it, read from commerce. */
export interface StoreContext {
  code: string;
  name: string;
  address: string;
  supportEmail: string | null;
  storefrontUrl: string;
  /** The postal address for email footers, from Settings > Store; empty until the store adds it. */
  businessAddress: string | null;
  brand: EmailBrand;
  team: TeamMember[];
}

const CACHE_MS = 60_000;

export class StoreNotFound extends Error {
  constructor(code: string) {
    super(`Commerce has no store ${code}`);
  }
}

/** Commerce's internal routes for messaging, behind the shared internal key. */
@Injectable()
export class CommerceClient {
  private cache = new Map<string, { at: number; value: StoreContext }>();

  async store(code: string): Promise<StoreContext> {
    const cached = this.cache.get(code);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    const response = await fetch(`${config.commerceUrl}/internal/messaging/stores/${encodeURIComponent(code)}`, {
      headers: { 'x-internal-key': config.internalKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) throw new StoreNotFound(code);
    if (!response.ok) throw new Error(`Commerce answered ${response.status} for store ${code}`);
    const value = (await response.json()) as StoreContext;
    this.cache.set(code, { at: Date.now(), value });
    return value;
  }

  /** A store's details, or null when commerce has no such store (an unknown name is not an error to retry). */
  async storeIfExists(code: string): Promise<StoreContext | null> {
    try {
      return await this.store(code);
    } catch (error) {
      if (error instanceof StoreNotFound) return null;
      throw error;
    }
  }

  /** Drops a store's cached details, after commerce says they changed. */
  forget(code: string): void {
    this.cache.delete(code);
  }
}
