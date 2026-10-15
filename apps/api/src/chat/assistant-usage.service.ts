import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AssistantUsageService {
  constructor(private prisma: PrismaService) {}

  async countMessage(owner: string): Promise<number> {
    const day = new Date(new Date().toISOString().slice(0, 10));
    const usage = await this.prisma.assistantUsage.upsert({
      where: { owner_day: { owner, day } },
      create: { owner, day, count: 1 },
      update: { count: { increment: 1 } },
    });
    return usage.count;
  }
}
