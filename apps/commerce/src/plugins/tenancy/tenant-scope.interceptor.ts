import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { ForbiddenError, ID, idsAreEqual, internal_getRequestContext, Permission, RequestContext, TaxRate, TransactionalConnection } from '@vendure/core';
import { GraphQLResolveInfo } from 'graphql';
import { from, Observable, of, switchMap } from 'rxjs';
import { storeOfTaxCategory, storeTaxCategoryId } from './store-tax-category';
import { identifierBelongsToChannel, isMerchantChannel } from './tenant-identity';

const NO_CHANNEL = '-1';
const SHARED_BETWEEN_STORES = new Set([
    'customerGroups',
    'customerGroup',
    'tag',
    'tags',
    'createCustomerGroup',
    'updateCustomerGroup',
    'deleteCustomerGroup',
    'deleteCustomerGroups',
    'addCustomersToGroup',
    'removeCustomersFromGroup',
    'createTag',
    'updateTag',
    'deleteTag',
    'createTaxCategory',
    'updateTaxCategory',
    'deleteTaxCategory',
    'deleteTaxCategories',
    'createTaxRate',
    'updateTaxRate',
    'deleteTaxRate',
    'deleteTaxRates',
]);
const STORE_TAX_FIELDS = new Set(['taxCategories', 'taxCategory', 'taxRates', 'taxRate', 'createProductVariants', 'updateProductVariants']);

type ListArgs = { id?: ID; options?: { filter?: Record<string, unknown> } };
type VariantArgs = { input?: Array<{ taxCategoryId?: ID | null }> };

/**
 * Keeps every shop request inside one merchant: no shopping on the default
 * channel (it contains every merchant's catalog), and a session only works on
 * the channel its customer belongs to. Vendure moves a session to whichever
 * channel a request names, so the binding is the session user's channel-scoped
 * identifier, not its active channel.
 */
@Injectable()
export class TenantScopeInterceptor implements NestInterceptor {
    constructor(private connection: TransactionalConnection) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        if (context.getType<string>() === 'graphql') {
            const req = context.getArgByIndex(2)?.req;
            const ctx = req ? internal_getRequestContext(req, context) : undefined;
            if (ctx?.apiType === 'shop') {
                if (!isMerchantChannel(ctx)) {
                    throw new ForbiddenError();
                }
                const identifier = ctx.session?.user?.identifier;
                if (identifier && !identifierBelongsToChannel(identifier, ctx.channel.code)) {
                    throw new ForbiddenError();
                }
            }
            if (ctx?.apiType === 'admin') {
                const info = context.getArgByIndex(3) as GraphQLResolveInfo | undefined;
                const root = info?.parentType?.name === 'Query' || info?.parentType?.name === 'Mutation';
                if (root && SHARED_BETWEEN_STORES.has(info.fieldName) && ownStoreIds(ctx)) {
                    throw new ForbiddenError();
                }
                const field = info?.parentType?.name === 'Query' ? info.fieldName : undefined;
                const stores = field === 'channels' || field === 'channel' ? ownStoreIds(ctx) : null;
                if (stores) {
                    const args = context.getArgByIndex(1) as ListArgs;
                    if (field === 'channel') {
                        if (!stores.includes(String(args.id))) {
                            return of(null);
                        }
                    } else {
                        narrow(args, { id: { in: stores.length ? stores : [NO_CHANNEL] } });
                    }
                }
                if (root && STORE_TAX_FIELDS.has(info.fieldName)) {
                    return from(this.scopeTax(ctx, info.fieldName, context.getArgByIndex(1))).pipe(
                        switchMap(allowed => (allowed ? next.handle() : of(null))),
                    );
                }
            }
        }
        return next.handle();
    }

    private async scopeTax(ctx: RequestContext, field: string, args: ListArgs & VariantArgs): Promise<boolean> {
        const own = await storeTaxCategoryId(this.connection, ctx.channelId);
        if (field === 'createProductVariants' || field === 'updateProductVariants') {
            for (const input of args.input ?? []) {
                await this.assignCategory(input, own, field === 'createProductVariants');
            }
            return true;
        }
        if (!ownStoreIds(ctx)) {
            return true;
        }
        const category = own ?? NO_CHANNEL;
        switch (field) {
            case 'taxCategories':
                narrow(args, { id: { eq: category } });
                return true;
            case 'taxRates':
                narrow(args, { categoryId: { eq: category } });
                return true;
            case 'taxCategory':
                return idsAreEqual(args.id, category);
            default: {
                const rate = await this.connection.rawConnection.getRepository(TaxRate).findOne({ where: { id: args.id }, select: { id: true, categoryId: true } });
                return idsAreEqual(rate?.categoryId, category);
            }
        }
    }

    private async assignCategory(input: { taxCategoryId?: ID | null }, own: ID | undefined, whenMissing: boolean): Promise<void> {
        if (own == null || (input.taxCategoryId == null && !whenMissing) || idsAreEqual(input.taxCategoryId ?? undefined, own)) {
            return;
        }
        if (input.taxCategoryId != null && (await storeOfTaxCategory(this.connection, input.taxCategoryId)) != null) {
            throw new ForbiddenError();
        }
        input.taxCategoryId = own;
    }
}

function narrow(args: ListArgs, own: Record<string, unknown>): void {
    const filter = args.options?.filter;
    args.options = { ...(args.options ?? {}), filter: filter ? { _and: [filter, own] } : own };
}

function ownStoreIds(ctx: RequestContext): string[] | null {
    const user = ctx.session?.user;
    if (!user) {
        return null;
    }
    if (user.channelPermissions.some(channel => channel.permissions.includes(Permission.SuperAdmin))) {
        return null;
    }
    return user.channelPermissions.filter(channel => channel.code !== DEFAULT_CHANNEL_CODE).map(channel => String(channel.id));
}
