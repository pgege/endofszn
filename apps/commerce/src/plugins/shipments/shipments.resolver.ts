import { Parent, ResolveField, Resolver } from '@nestjs/graphql';
import type { Fulfillment } from '@vendure/core';
import gql from 'graphql-tag';
import { carrierShown, trackingNumberShown, trackingUrlOf } from './tracking';

export const shipmentsApiExtensions = gql`
    extend type Fulfillment {
        "The carrier's name as shoppers see it, or null when the store chose Other carrier."
        carrier: String
        "The tracking number, or null when the store gave a tracking link instead or none."
        trackingNumber: String
        "The link that tracks the shipment: the carrier's page for the number, or the link the store gave."
        trackingUrl: String
    }
`;

/** The same three fields in the Admin and Shop APIs, worked out from the fulfilment's method and tracking code. */
@Resolver('Fulfillment')
export class ShipmentFieldsResolver {
    @ResolveField()
    carrier(@Parent() fulfillment: Fulfillment): string | null {
        return carrierShown(fulfillment.method);
    }

    @ResolveField()
    trackingNumber(@Parent() fulfillment: Fulfillment): string | null {
        return trackingNumberShown(fulfillment.trackingCode);
    }

    @ResolveField()
    trackingUrl(@Parent() fulfillment: Fulfillment): string | null {
        return trackingUrlOf(fulfillment.method, fulfillment.trackingCode);
    }
}
