import { Controller, Get, Headers, Query } from '@nestjs/common';
import { CommerceClient } from './commerce.client';

@Controller('api')
export class StorefrontController {
  constructor(private commerce: CommerceClient) {}

  @Get('storefront')
  storefront(
    @Query('store') store: string | undefined,
    @Query('host') hostParam: string | undefined,
    @Headers('x-forwarded-host') forwardedHost: string | undefined,
    @Headers('host') host: string | undefined,
  ) {
    return this.commerce.storefront({ host: hostParam ?? forwardedHost ?? host, store });
  }
}
