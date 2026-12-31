import { BadRequestException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../database/prisma.service';

const input = z.object({ businessAddress: z.string().trim().max(300).nullish() });

/** Settings that apply to every store, kept by platform admins. */
@Injectable()
export class PlatformSettingsService {
  constructor(private prisma: PrismaService) {}

  async get() {
    const row = await this.prisma.platformSettings.findUnique({ where: { id: 1 } });
    return { businessAddress: row?.businessAddress ?? null };
  }

  async update(value: unknown) {
    const result = input.safeParse(value);
    if (!result.success) throw new BadRequestException(result.error.issues.map(issue => issue.message).join('; '));
    const businessAddress = result.data.businessAddress || null;
    await this.prisma.platformSettings.upsert({ where: { id: 1 }, create: { id: 1, businessAddress }, update: { businessAddress } });
    return this.get();
  }
}
