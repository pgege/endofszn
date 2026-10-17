import { CreateCustomerInput, SetCustomerForOrderResult } from '@vendure/common/lib/generated-shop-types';
import { AlreadyLoggedInError } from '@vendure/core/dist/common/error/generated-graphql-shop-errors';
import {
    ChannelService,
    Customer,
    CustomerChannelAssignmentStrategy,
    CustomerEvent,
    ErrorResultUnion,
    EventBus,
    GuestCheckoutError,
    GuestCheckoutStrategy,
    Injector,
    normalizeEmailAddress,
    Order,
    RequestContext,
    TransactionalConnection,
} from '@vendure/core';

const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
 * Vendure's default finds the customer with the email in any store, edits them
 * and adds the current store to them. A guest's order goes on a guest record of
 * this store instead: one per email, never a registered customer's record, and
 * never another store's. Guest records have no login.
 */
export class StoreGuestCheckoutStrategy implements GuestCheckoutStrategy {
    private connection!: TransactionalConnection;
    private channelService!: ChannelService;
    private eventBus!: EventBus;

    init(injector: Injector) {
        this.connection = injector.get(TransactionalConnection);
        this.channelService = injector.get(ChannelService);
        this.eventBus = injector.get(EventBus);
    }

    async setCustomerForOrder(
        ctx: RequestContext,
        _order: Order,
        input: CreateCustomerInput,
    ): Promise<ErrorResultUnion<SetCustomerForOrderResult, Customer>> {
        if (ctx.activeUserId) {
            return new AlreadyLoggedInError();
        }
        const emailAddress = normalizeEmailAddress(input.emailAddress ?? '');
        if (!EMAIL_ADDRESS.test(emailAddress)) {
            return new GuestCheckoutError({ errorDetail: 'Enter a valid email address' });
        }
        const repository = this.connection.getRepository(ctx, Customer);
        await repository.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`guest-checkout:${String(ctx.channelId)}:${emailAddress}`]);
        const details = {
            firstName: input.firstName?.trim() ?? '',
            lastName: input.lastName?.trim() ?? '',
            phoneNumber: input.phoneNumber?.trim() ?? '',
        };
        const existing = await repository
            .createQueryBuilder('customer')
            .innerJoin('customer.channels', 'channel', 'channel.id = :channelId', { channelId: ctx.channelId })
            .leftJoin('customer.user', 'user')
            .where('customer.emailAddress = :emailAddress', { emailAddress })
            .andWhere('user.id IS NULL')
            .andWhere('customer.deletedAt IS NULL')
            .orderBy('customer.id', 'ASC')
            .getOne();
        if (existing) {
            for (const [field, value] of Object.entries(details)) {
                if (value) {
                    existing[field as keyof typeof details] = value;
                }
            }
            return repository.save(existing);
        }
        const customer = new Customer({ emailAddress, title: '', ...details, customFields: { guestCheckout: true } });
        await this.channelService.assignToCurrentChannel(customer, ctx);
        const saved = await repository.save(customer);
        await this.eventBus.publish(new CustomerEvent(ctx, saved, 'created', input));
        return saved;
    }
}
