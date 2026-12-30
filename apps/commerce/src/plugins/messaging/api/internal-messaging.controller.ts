import { Controller, Get, Headers, NotFoundException, Param, UnauthorizedException } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { Channel, RequestContextService, TransactionalConnection } from '@vendure/core';
import { matchesInternalKey } from '../../assistant/internal-key';
import { StoreBrandService } from '../../brand/services/store-brand.service';
import { StoreCheckoutSettingsService } from '../../checkout/services/store-checkout-settings.service';
import { storefrontUrlFor, StoreDomainService } from '../../stores/services/store-domain.service';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { StoreTeamService } from '../../team/services/store-team.service';

const ASSET_BASE = () => `${(process.env.COMMERCE_PUBLIC_URL ?? `http://localhost:${process.env.COMMERCE_PORT ?? 3101}`).replace(/\/$/, '')}/media/`;

/**
 * What the messaging service needs to send as a store: its name, addresses, brand and team. Internal only (the shared
 * key), read when messaging renders an email or works out who an alert reaches.
 */
@Controller('internal/messaging/stores')
export class InternalMessagingController {
    constructor(
        private connection: TransactionalConnection,
        private requestContexts: RequestContextService,
        private brands: StoreBrandService,
        private domains: StoreDomainService,
        private checkoutSettings: StoreCheckoutSettingsService,
        private team: StoreTeamService,
    ) {}

    @Get(':code')
    async store(@Headers('x-internal-key') key: string | undefined, @Param('code') code: string) {
        if (!matchesInternalKey(key)) throw new UnauthorizedException('Unknown caller');
        const channel = code === DEFAULT_CHANNEL_CODE ? null : await this.connection.rawConnection.getRepository(Channel).findOne({ where: { code } });
        if (!channel) throw new NotFoundException(`There is no store ${code}`);
        const ctx = await this.requestContexts.create({ apiType: 'admin', channelOrToken: channel });
        const [brand, address, settings, team] = await Promise.all([this.brands.forStore(ctx), this.domains.addressOf(ctx, channel.id), this.checkoutSettings.forStore(ctx), this.team.team(ctx)]);
        return {
            code: channel.code,
            name: storeNameOf(channel),
            address,
            supportEmail: settings.supportEmail ?? null,
            storefrontUrl: storefrontUrlFor(address),
            businessAddress: null,
            brand: {
                primary: brand.primary,
                accent: brand.accent,
                headingFont: brand.headingFont,
                bodyFont: brand.bodyFont,
                radius: brand.radius,
                logoUrl: brand.logo?.preview ? `${ASSET_BASE()}${brand.logo.preview}?h=80` : null,
            },
            team: team.members.map(member => ({ userId: String(member.userId), name: member.name, email: member.emailAddress, role: member.role === 'OWNER' ? 'owner' : 'staff' })),
        };
    }
}
