import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Headers,
    HttpCode,
    Post,
    UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { MerchantProvisioningService } from './merchant-provisioning.service';

interface CreateMerchantBody {
    storeName?: unknown;
    locale?: unknown;
    admin?: {
        emailAddress?: unknown;
        firstName?: unknown;
        lastName?: unknown;
        externalIdentifier?: unknown;
    };
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function matchesInternalKey(key: string | undefined): boolean {
    const expected = process.env.COMMERCE_INTERNAL_KEY;
    if (!expected || !key) {
        return false;
    }
    const digest = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(key), digest(expected));
}

@Controller('internal/merchants')
export class InternalMerchantsController {
    constructor(private provisioning: MerchantProvisioningService) {}

    @Post()
    @HttpCode(201)
    async create(@Headers('x-internal-key') key: string | undefined, @Body() body: CreateMerchantBody) {
        if (!matchesInternalKey(key)) {
            throw new UnauthorizedException();
        }
        const storeName = text(body?.storeName, 60);
        const emailAddress = text(body?.admin?.emailAddress, 254);
        const externalIdentifier = text(body?.admin?.externalIdentifier, 512);
        if (!storeName || !emailAddress.includes('@') || !externalIdentifier) {
            throw new BadRequestException('A store name, email address and external identifier are required');
        }
        if (await this.provisioning.findAdministrator({ emailAddress, externalIdentifier })) {
            throw new ConflictException('This account already has a store');
        }
        const { code, storefrontUrl } = await this.provisioning.provision({
            storeName,
            locale: text(body?.locale, 35) || undefined,
            admin: {
                emailAddress,
                firstName: text(body?.admin?.firstName, 100),
                lastName: text(body?.admin?.lastName, 100),
                externalIdentifier,
            },
        });
        return { code, storefrontUrl };
    }
}
