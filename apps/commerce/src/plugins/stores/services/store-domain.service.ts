import { Injectable } from '@nestjs/common';
import { CacheService, ID, idsAreEqual, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { In, MoreThan } from 'typeorm';
import { StoreDomain } from '../entities/store-domain.entity';

const LOOKUP_TTL_MS = 60_000;
const REDIRECT_DAYS = 90;
const ADDRESS_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export const RESERVED_ADDRESSES = new Set(
    'accounts admin api app assets auth cdn checkout dashboard default help internal mail media preview shop static status store support www'.split(' '),
);

export interface StoreLookup {
    channelId: ID;
    redirectTo?: string;
}

export interface FormerAddress {
    address: string;
    redirectsUntil: Date;
}

export function storefrontUrlFor(address: string): string {
    const template = process.env.STOREFRONT_URL_TEMPLATE ?? 'http://{code}.localhost:4200';
    return template.replace('{code}', address).replace(/\/+$/, '');
}

export function hostnameFor(address: string): string {
    return new URL(storefrontUrlFor(address)).hostname;
}

export function addressOf(hostname: string): string {
    return hostname.split('.')[0];
}

export function addressProblem(address: string): string | undefined {
    if (!ADDRESS_PATTERN.test(address)) {
        return 'A store address is 3 to 40 lowercase letters, numbers and hyphens, and starts and ends with a letter or number';
    }
    if (RESERVED_ADDRESSES.has(address)) {
        return `The address ${address} is reserved`;
    }
    return undefined;
}

function cacheKey(hostname: string): string {
    return `endofszn:store-domain:${hostname}`;
}

function storeTag(channelId: ID): string {
    return `endofszn:store-domains:${String(channelId)}`;
}

function isUniqueViolation(error: unknown): boolean {
    const code = (error as { code?: string; driverError?: { code?: string } })?.driverError?.code ?? (error as { code?: string })?.code;
    return code === '23505';
}

@Injectable()
export class StoreDomainService {
    constructor(
        private connection: TransactionalConnection,
        private cache: CacheService,
    ) {}

    async lookup(hostname: string): Promise<StoreLookup | null> {
        const key = cacheKey(hostname);
        const cached = await this.cache.get<StoreLookup | { channelId: null }>(key);
        if (cached) {
            return cached.channelId == null ? null : (cached as StoreLookup);
        }
        const found = await this.find(hostname);
        await this.cache.set(key, found ?? { channelId: null }, {
            ttl: LOOKUP_TTL_MS,
            tags: found ? [storeTag(found.channelId)] : [],
        });
        return found;
    }

    async addressOf(ctx: RequestContext, channelId: ID): Promise<string> {
        const primary = await this.connection.getRepository(ctx, StoreDomain).findOne({ where: { channelId, primary: true } });
        if (!primary) {
            throw new Error(`The store ${String(channelId)} has no address`);
        }
        return addressOf(primary.hostname);
    }

    async addressesOf(ctx: RequestContext, channelIds: ID[]): Promise<Map<string, string>> {
        const rows = channelIds.length
            ? await this.connection.getRepository(ctx, StoreDomain).find({ where: { channelId: In(channelIds), primary: true } })
            : [];
        return new Map(rows.map(row => [String(row.channelId), addressOf(row.hostname)]));
    }

    async formerAddresses(ctx: RequestContext, channelId: ID): Promise<FormerAddress[]> {
        const rows = await this.connection.getRepository(ctx, StoreDomain).find({
            where: { channelId, primary: false, redirectUntil: MoreThan(new Date()) },
            order: { redirectUntil: 'ASC' },
        });
        return rows.map(row => ({ address: addressOf(row.hostname), redirectsUntil: row.redirectUntil as Date }));
    }

    async isTaken(ctx: RequestContext, address: string): Promise<boolean> {
        return this.connection.getRepository(ctx, StoreDomain).exists({ where: { hostname: hostnameFor(address) } });
    }

    async add(ctx: RequestContext, channelId: ID, address: string): Promise<void> {
        await this.connection
            .getRepository(ctx, StoreDomain)
            .save(new StoreDomain({ hostname: hostnameFor(address), channelId, primary: true, redirectUntil: null }));
    }

    async claim(ctx: RequestContext, channelId: ID, address: string): Promise<void> {
        const problem = addressProblem(address);
        if (problem) {
            throw new UserInputError(problem);
        }
        const hostname = hostnameFor(address);
        const repo = this.connection.getRepository(ctx, StoreDomain);
        const current = await repo.findOne({ where: { channelId, primary: true } });
        if (current?.hostname === hostname) {
            return;
        }
        const holder = await repo.findOne({ where: { hostname } });
        const ours = holder && idsAreEqual(holder.channelId, channelId);
        if (holder && !ours) {
            const released = !holder.primary && (!holder.redirectUntil || holder.redirectUntil <= new Date());
            if (!released) {
                throw new UserInputError(`The address ${address} is taken`);
            }
            await repo.delete(holder.id);
        }
        if (current) {
            await repo.update(current.id, { primary: false, redirectUntil: new Date(Date.now() + REDIRECT_DAYS * 86_400_000) });
        }
        try {
            if (ours) {
                await repo.update(holder.id, { primary: true, redirectUntil: null });
            } else {
                await repo.save(new StoreDomain({ hostname, channelId, primary: true, redirectUntil: null }));
            }
        } catch (error) {
            if (isUniqueViolation(error)) {
                throw new UserInputError(`The address ${address} is taken`);
            }
            throw error;
        }
    }

    async forget(channelId: ID, addresses: string[]): Promise<void> {
        await this.cache.invalidateTags([storeTag(channelId)]);
        await Promise.all(addresses.map(address => this.cache.delete(cacheKey(hostnameFor(address)))));
    }

    private async find(hostname: string): Promise<StoreLookup | null> {
        const repo = this.connection.rawConnection.getRepository(StoreDomain);
        const domain = await repo.findOne({ where: { hostname } });
        if (!domain) {
            return null;
        }
        if (domain.primary) {
            return { channelId: domain.channelId };
        }
        if (!domain.redirectUntil || domain.redirectUntil <= new Date()) {
            return null;
        }
        const primary = await repo.findOne({ where: { channelId: domain.channelId, primary: true } });
        return {
            channelId: domain.channelId,
            redirectTo: primary ? storefrontUrlFor(addressOf(primary.hostname)) : undefined,
        };
    }
}
