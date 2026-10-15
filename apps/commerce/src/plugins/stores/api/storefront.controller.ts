import { Controller, Get, NotFoundException, Query } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, ChannelService, idsAreEqual, RequestContextService } from '@vendure/core';
import { StoreDomainService, storefrontUrlFor } from '../services/store-domain.service';
import { storeNameOf } from '../services/store-profile.service';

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
        private domains: StoreDomainService,
    ) {}

    @Get('health')
    health() {
        return { status: 'ok', service: 'commerce' };
    }

    @Get('storefront')
    async storefront(@Query('host') host?: string, @Query('store') store?: string) {
        const ctx = await this.requestContextService.create({ apiType: 'admin' });
        const stores = (await this.channelService.findAll(ctx)).items.filter(
            channel => channel.code !== DEFAULT_CHANNEL_CODE,
        );
        const hostname = host?.split(':')[0].toLowerCase();
        const lookup = !store && hostname ? await this.domains.lookup(hostname) : null;
        const match = store
            ? stores.find(channel => channel.code === store)
            : lookup
              ? stores.find(channel => idsAreEqual(channel.id, lookup.channelId))
              : undefined;
        if (!match) {
            throw new NotFoundException('No storefront is configured for this host');
        }
        const listed = IS_DEV ? stores : [match];
        const addresses = await this.domains.addressesOf(
            ctx,
            listed.map(channel => channel.id),
        );
        const describe = (channel: Channel) => {
            const address = addresses.get(String(channel.id)) ?? channel.code;
            return {
                code: channel.code,
                token: channel.token,
                name: storeNameOf(channel),
                currencyCode: channel.defaultCurrencyCode,
                url: storefrontUrlFor(address),
            };
        };
        return {
            ...describe(match),
            redirectTo: lookup?.redirectTo,
            stores: IS_DEV ? stores.map(describe) : undefined,
        };
    }
}
