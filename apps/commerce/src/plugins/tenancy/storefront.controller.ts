import { Controller, Get, NotFoundException, Query } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, ChannelService, RequestContextService } from '@vendure/core';

interface StorefrontFields {
    storefrontName?: string | null;
    storefrontDomains?: string[] | null;
}

const IS_DEV = process.env.APP_ENV !== 'prod';

/**
 * Public lookup from a storefront's host (or a `store` code in local dev) to
 * its merchant channel. The channel token it returns is what a storefront
 * already sends on every Shop API call, so nothing here is secret.
 */
@Controller('api/commerce')
export class StorefrontController {
    constructor(
        private channelService: ChannelService,
        private requestContextService: RequestContextService,
    ) {}

    @Get('health')
    health() {
        return { status: 'ok', service: 'commerce' };
    }

    @Get('storefront')
    async storefront(@Query('host') host?: string, @Query('store') store?: string) {
        const ctx = await this.requestContextService.create({ apiType: 'admin' });
        const merchants = (await this.channelService.findAll(ctx)).items.filter(
            channel => channel.code !== DEFAULT_CHANNEL_CODE,
        );
        const hostname = host?.split(':')[0].toLowerCase();
        const match = store
            ? merchants.find(channel => channel.code === store)
            : hostname
              ? merchants.find(channel => fields(channel).storefrontDomains?.includes(hostname))
              : undefined;
        if (!match) {
            throw new NotFoundException('No storefront is configured for this host');
        }
        return {
            ...describe(match),
            stores: IS_DEV ? merchants.map(describe) : undefined,
        };
    }
}

function fields(channel: Channel): StorefrontFields {
    return channel.customFields as StorefrontFields;
}

function describe(channel: Channel) {
    return {
        code: channel.code,
        token: channel.token,
        name: fields(channel).storefrontName ?? channel.code,
        currencyCode: channel.defaultCurrencyCode,
    };
}
