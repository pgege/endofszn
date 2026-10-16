import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, CurrencyCode, EventBus, ID, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { Not } from 'typeorm';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { PLATFORM_FEE_DEFAULT_KEY, PlatformFee, PlatformFeeMode, storeFeeKey } from '../entities/platform-fee.entity';
import { FeeTerms, PlatformFeeEvent } from '../payments.events';

export type StoreFeeMode = 'DEFAULT' | 'OFF' | 'CUSTOM';

export interface StorePlatformFee {
    storeId: ID;
    storeName: string;
    currencyCode: CurrencyCode;
    mode: StoreFeeMode;
    percentBps: number;
    fixedMinor: number;
    effective: FeeTerms;
}

export interface PlatformFees {
    default: FeeTerms;
    stores: StorePlatformFee[];
}

export interface StorePlatformFeeInput {
    storeId: ID;
    mode: StoreFeeMode;
    percentBps?: number | null;
    fixedMinor?: number | null;
}

const MAX_PERCENT_BPS = 3_000;
const MAX_FIXED_MINOR = 10_000;
const OFF: FeeTerms = { enabled: false, percentBps: 0, fixedMinor: 0 };

function checkTerms(percentBps: number, fixedMinor: number): void {
    if (!Number.isInteger(percentBps) || percentBps < 0 || percentBps > MAX_PERCENT_BPS) {
        throw new UserInputError(`The percentage is 0 to ${MAX_PERCENT_BPS / 100}%, in basis points (250 is 2.5%)`);
    }
    if (!Number.isInteger(fixedMinor) || fixedMinor < 0 || fixedMinor > MAX_FIXED_MINOR) {
        throw new UserInputError(`The fixed amount is 0 to ${MAX_FIXED_MINOR} in the store currency's smallest unit`);
    }
}

export function feeAmount(amount: number, terms: FeeTerms): number | undefined {
    if (!terms.enabled || amount < 2) {
        return undefined;
    }
    const fee = Math.round((amount * terms.percentBps) / 10_000) + terms.fixedMinor;
    return fee > 0 ? Math.min(fee, amount - 1) : undefined;
}

@Injectable()
export class PlatformFeeService {
    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
    ) {}

    async platformDefault(ctx: RequestContext): Promise<FeeTerms> {
        const row = await this.repo(ctx).findOne({ where: { key: PLATFORM_FEE_DEFAULT_KEY } });
        return row ? { enabled: row.mode === 'custom', percentBps: row.percentBps, fixedMinor: row.fixedMinor } : OFF;
    }

    async forStore(ctx: RequestContext, channelId: ID): Promise<FeeTerms> {
        const [defaults, row] = await Promise.all([
            this.platformDefault(ctx),
            this.repo(ctx).findOne({ where: { key: storeFeeKey(channelId) } }),
        ]);
        return this.effective(defaults, row);
    }

    async list(ctx: RequestContext): Promise<PlatformFees> {
        const defaults = await this.platformDefault(ctx);
        const channels = await this.connection
            .getRepository(ctx, Channel)
            .find({ where: { code: Not(DEFAULT_CHANNEL_CODE) }, order: { id: 'ASC' } });
        const rows = new Map((await this.repo(ctx).find()).map(row => [row.key, row]));
        return {
            default: defaults,
            stores: channels.map(channel => {
                const row = rows.get(storeFeeKey(channel.id));
                return {
                    storeId: channel.id,
                    storeName: storeNameOf(channel),
                    currencyCode: channel.defaultCurrencyCode,
                    mode: (row?.mode ?? 'default').toUpperCase() as StoreFeeMode,
                    percentBps: row?.mode === 'custom' ? row.percentBps : 0,
                    fixedMinor: row?.mode === 'custom' ? row.fixedMinor : 0,
                    effective: this.effective(defaults, row),
                };
            }),
        };
    }

    async updateDefault(ctx: RequestContext, input: FeeTerms): Promise<PlatformFees> {
        checkTerms(input.percentBps, input.fixedMinor);
        const before = await this.platformDefault(ctx);
        await this.save(ctx, PLATFORM_FEE_DEFAULT_KEY, null, input.enabled ? 'custom' : 'off', input.percentBps, input.fixedMinor);
        await this.eventBus.publish(new PlatformFeeEvent(ctx, null, before, await this.platformDefault(ctx), ctx.activeUserId));
        return this.list(ctx);
    }

    async setStore(ctx: RequestContext, input: StorePlatformFeeInput): Promise<PlatformFees> {
        const channel = await this.connection.getRepository(ctx, Channel).findOne({ where: { id: input.storeId } });
        if (!channel || channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('There is no such store');
        }
        const custom = input.mode === 'CUSTOM';
        const percentBps = custom ? input.percentBps ?? 0 : 0;
        const fixedMinor = custom ? input.fixedMinor ?? 0 : 0;
        checkTerms(percentBps, fixedMinor);
        const before = await this.forStore(ctx, channel.id);
        await this.save(ctx, storeFeeKey(channel.id), channel.id, input.mode.toLowerCase() as PlatformFeeMode, percentBps, fixedMinor);
        const after = await this.forStore(ctx, channel.id);
        await this.eventBus.publish(new PlatformFeeEvent(ctx.copy(channel), channel, before, after, ctx.activeUserId));
        return this.list(ctx);
    }

    private effective(defaults: FeeTerms, row: PlatformFee | null | undefined): FeeTerms {
        if (!row || row.mode === 'default') {
            return defaults;
        }
        return row.mode === 'custom' ? { enabled: true, percentBps: row.percentBps, fixedMinor: row.fixedMinor } : OFF;
    }

    private async save(
        ctx: RequestContext,
        key: string,
        channelId: ID | null,
        mode: PlatformFeeMode,
        percentBps: number,
        fixedMinor: number,
    ): Promise<void> {
        const repo = this.repo(ctx);
        const row = (await repo.findOne({ where: { key } })) ?? new PlatformFee({ key, channelId });
        Object.assign(row, { mode, percentBps, fixedMinor, updatedById: ctx.activeUserId ?? null });
        await repo.save(row);
    }

    private repo(ctx: RequestContext) {
        return this.connection.getRepository(ctx, PlatformFee);
    }
}
