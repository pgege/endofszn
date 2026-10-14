import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { normalizeEmailAddress, RequestContext } from '@vendure/core';

/**
 * Customers are global by email in Vendure, so every merchant's customer logins
 * live under a channel-scoped identifier. The same email can then hold separate,
 * unrelated accounts with different merchants.
 */
export function tenantIdentifier(channelCode: string, emailAddress: string): string {
    return normalizeEmailAddress(`${channelCode}:${emailAddress.trim()}`);
}

export function identifierBelongsToChannel(identifier: string, channelCode: string): boolean {
    return identifier.startsWith(`${channelCode}:`);
}

export function isMerchantChannel(ctx: RequestContext): boolean {
    return ctx.channel.code !== DEFAULT_CHANNEL_CODE;
}
