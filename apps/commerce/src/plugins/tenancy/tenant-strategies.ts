import { CreateCustomerInput, SetCustomerForOrderResult } from '@vendure/common/lib/generated-shop-types';
import {
    Customer,
    CustomerChannelAssignmentStrategy,
    ErrorResultUnion,
    GuestCheckoutError,
    GuestCheckoutStrategy,
    Order,
    RequestContext,
} from '@vendure/core';

/**
 * A customer belongs to the merchant they registered with. Vendure would
 * otherwise add them to any channel they authenticate against.
 */
export class NoCrossTenantAssignmentStrategy implements CustomerChannelAssignmentStrategy {
    canAssignCustomerToChannel(): boolean {
        return false;
    }
}

/**
 * Guest checkout looks customers up by email across every channel and attaches
 * the order to whichever one it finds, so checkout requires a signed-in
 * customer of this store.
 */
export class SignedInCheckoutOnlyStrategy implements GuestCheckoutStrategy {
    setCustomerForOrder(
        _ctx: RequestContext,
        _order: Order,
        _input: CreateCustomerInput,
    ): ErrorResultUnion<SetCustomerForOrderResult, Customer> {
        return new GuestCheckoutError({ errorDetail: 'Sign in to this store to check out' });
    }
}
