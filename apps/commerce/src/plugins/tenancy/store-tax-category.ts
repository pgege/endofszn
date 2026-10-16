import { ID, TransactionalConnection } from '@vendure/core';
import { StoreTaxCategory } from './entities/store-tax-category.entity';

const categories = new Map<string, ID>();

export async function storeTaxCategoryId(connection: TransactionalConnection, channelId: ID): Promise<ID | undefined> {
    const known = categories.get(String(channelId));
    if (known != null) {
        return known;
    }
    const row = await connection.rawConnection.getRepository(StoreTaxCategory).findOne({ where: { channelId } });
    if (row) {
        categories.set(String(channelId), row.taxCategoryId);
    }
    return row?.taxCategoryId;
}

export async function storeOfTaxCategory(connection: TransactionalConnection, taxCategoryId: ID): Promise<ID | undefined> {
    const row = await connection.rawConnection.getRepository(StoreTaxCategory).findOne({ where: { taxCategoryId } });
    return row?.channelId;
}
