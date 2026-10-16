import { Channel, idsAreEqual, Injector, Order, RequestContext, TaxRateService, TaxZoneStrategy, TransactionalConnection, Zone } from '@vendure/core';
import { storeTaxCategoryId } from '../tenancy/store-tax-category';
import { countryZone, provinceZone, regionOf } from './tax-regions';

export class StoreTaxZoneStrategy implements TaxZoneStrategy {
    private taxRates: TaxRateService;
    private connection: TransactionalConnection;

    init(injector: Injector) {
        this.taxRates = injector.get(TaxRateService);
        this.connection = injector.get(TransactionalConnection);
    }

    async determineTaxZone(ctx: RequestContext, zones: Zone[], channel: Channel, order?: Order): Promise<Zone> {
        const address = order?.shippingAddress?.countryCode ? order.shippingAddress : order?.billingAddress;
        const country = address?.countryCode ? countryZone(zones, address.countryCode) : undefined;
        if (!country) {
            return channel.defaultTaxZone;
        }
        const province = address?.province ? provinceZone(zones, regionOf(country)?.id as string, address.province) : undefined;
        if (province && (await this.hasRate(ctx, channel, province))) {
            return province;
        }
        return country;
    }

    private async hasRate(ctx: RequestContext, channel: Channel, zone: Zone): Promise<boolean> {
        const categoryId = await storeTaxCategoryId(this.connection, channel.id);
        if (categoryId == null) {
            return false;
        }
        const rate = await this.taxRates.getApplicableTaxRate(ctx, zone, categoryId);
        return idsAreEqual(rate.zoneId, zone.id);
    }
}
