import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  cost?: number;
}

interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const DEFAULT_MODEL = 'us.anthropic.claude-opus-5-5';
// The agents cache for an hour (`cache_config.ttl: 1h`), whose writes cost twice the input price; reads a tenth.
const DEFAULT_PRICES: Record<string, Price> = {
  'us.anthropic.claude-opus-5-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 10 },
  'us.anthropic.claude-sonnet-5': { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 6 },
  'us.anthropic.claude-haiku-5-5': { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 2 },
};

function prices(): Record<string, Price> {
  try {
    return { ...DEFAULT_PRICES, ...(JSON.parse(process.env.MODEL_PRICES_JSON ?? '{}') as Record<string, Price>) };
  } catch {
    return DEFAULT_PRICES;
  }
}

export function costMicros(usage: TokenUsage, model: string): number {
  if (typeof usage.cost === 'number' && usage.cost > 0) return Math.round(usage.cost * 1_000_000);
  const table = prices();
  const price = table[model] ?? table[DEFAULT_MODEL];
  return Math.round(
    (usage.inputTokens ?? 0) * price.input + (usage.outputTokens ?? 0) * price.output + (usage.cacheReadInputTokens ?? 0) * price.cacheRead + (usage.cacheWriteInputTokens ?? 0) * price.cacheWrite,
  );
}

function thisMonth(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

@Injectable()
export class ModelBudgetService {
  private readonly logger = new Logger(ModelBudgetService.name);

  constructor(private prisma: PrismaService) {}

  budgetUsd(audience: string): number {
    const value = Number(process.env[`ASSISTANT_MONTHLY_BUDGET_USD_${audience.toUpperCase()}`] ?? process.env.ASSISTANT_MONTHLY_BUDGET_USD ?? 100);
    return Number.isFinite(value) && value > 0 ? value : Infinity;
  }

  async spentUsd(store: string, audience: string): Promise<number> {
    const row = await this.prisma.storeModelUsage.findUnique({ where: { store_month_audience: { store, month: thisMonth(), audience } } });
    return Number(row?.costMicros ?? 0n) / 1_000_000;
  }

  async withinBudget(store: string, audience: string): Promise<boolean> {
    return (await this.spentUsd(store, audience)) < this.budgetUsd(audience);
  }

  async record(store: string, audience: string, model: string, usage: TokenUsage): Promise<void> {
    const cost = BigInt(costMicros(usage, model));
    const input = BigInt((usage.inputTokens ?? 0) + (usage.cacheReadInputTokens ?? 0) + (usage.cacheWriteInputTokens ?? 0));
    const output = BigInt(usage.outputTokens ?? 0);
    const month = thisMonth();
    await this.prisma.storeModelUsage
      .upsert({
        where: { store_month_audience: { store, month, audience } },
        create: { store, month, audience, inputTokens: input, outputTokens: output, costMicros: cost, runs: 1 },
        update: { inputTokens: { increment: input }, outputTokens: { increment: output }, costMicros: { increment: cost }, runs: { increment: 1 } },
      })
      .catch(error => this.logger.warn(`Recording model usage for ${store} failed: ${String(error)}`));
  }
}
