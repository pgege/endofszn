import { Controller, DynamicModule, Get, Module, Type } from '@nestjs/common';

function healthController(prefix: string, service: string): Type<unknown> {
    @Controller(prefix)
    class HealthController {
        @Get('health')
        health() {
            return { status: 'ok', service };
        }
    }
    return HealthController;
}

/** `GET <prefix>/health`, e.g. `api/commerce/health`. */
@Module({})
export class HealthModule {
    static register(service: string, prefix = `api/${service}`): DynamicModule {
        return { module: HealthModule, controllers: [healthController(prefix, service)] };
    }
}
