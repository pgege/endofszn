import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { Audience } from './oidc-verifiers';

const HANDOFF_TTL_MS = 60_000;

const hash = (code: string) => createHash('sha256').update(code).digest('hex');

@Injectable()
export class HandoffService implements OnModuleInit, OnModuleDestroy {
  private sweeper?: NodeJS.Timeout;

  constructor(private prisma: PrismaService) {}

  onModuleInit() {
    this.sweeper = setInterval(() => void this.deleteExpired().catch(() => undefined), HANDOFF_TTL_MS);
    this.sweeper.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  async create(audience: Audience, targetOrigin: string, idToken: string): Promise<string> {
    const code = randomBytes(32).toString('base64url');
    await this.deleteExpired();
    await this.prisma.authHandoff.create({
      data: { id: hash(code), audience, targetOrigin, idToken, expiresAt: new Date(Date.now() + HANDOFF_TTL_MS) },
    });
    return code;
  }

  async redeem(code: unknown, origin: string | undefined): Promise<{ audience: string; idToken: string } | null> {
    if (typeof code !== 'string' || !code || code.length > 128) {
      return null;
    }
    const id = hash(code);
    const claimed = await this.prisma.authHandoff.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) {
      return null;
    }
    const handoff = await this.prisma.authHandoff.delete({ where: { id } });
    if (handoff.expiresAt.getTime() <= Date.now() || !origin || handoff.targetOrigin !== origin) {
      return null;
    }
    return { audience: handoff.audience, idToken: handoff.idToken };
  }

  private deleteExpired() {
    return this.prisma.authHandoff.deleteMany({ where: { expiresAt: { lte: new Date() } } });
  }
}
