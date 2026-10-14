import { Controller, ForbiddenException, Get, Req, UnauthorizedException } from '@nestjs/common';
import { CustomerService } from '@vendure/core';
import { Request } from 'express';
import { bearerToken, ShopperSessionResolver } from './shopper-session';

@Controller('api/commerce')
export class ShopperSessionController {
    constructor(
        private resolver: ShopperSessionResolver,
        private customerService: CustomerService,
    ) {}

    @Get('session')
    async session(@Req() req: Request) {
        const token = bearerToken(req);
        if (!token) {
            throw new UnauthorizedException('No session token');
        }
        const resolved = await this.resolver.resolve(token);
        if (resolved === 'expired') {
            throw new UnauthorizedException('The session has expired or was signed out');
        }
        if (resolved === 'not-a-shopper') {
            throw new ForbiddenException('Not a store shopper session');
        }
        const ctx = this.resolver.context(req, resolved);
        const customer = await this.customerService.findOneByUserId(ctx, resolved.session.user!.id);
        if (!customer) {
            throw new ForbiddenException('No customer for this session');
        }
        return {
            store: resolved.channel.code,
            customer_id: String(customer.id),
            email: customer.emailAddress,
            first_name: customer.firstName,
        };
    }
}
