import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Country, Logger, Populator, TransactionalConnection } from '@vendure/core';
import { referenceData } from '../reference-data';

// Any constant: it only has to be the same in every commerce server.
const LOCK_KEY = 7_405_311;

/**
 * Countries, zones and tax rates are the platform's reference data: store creation needs a zone for the
 * store's country. A new database (a fresh environment) gets them on the server's first start; a database
 * that has countries is left alone. Servers start together on AWS, so one loads while the others wait.
 */
@Injectable()
export class ReferenceDataService {
    constructor(
        private connection: TransactionalConnection,
        private moduleRef: ModuleRef,
    ) {}

    async ensure(): Promise<void> {
        const runner = this.connection.rawConnection.createQueryRunner();
        await runner.connect();
        try {
            await runner.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
            if ((await this.connection.rawConnection.getRepository(Country).count()) > 0) return;
            Logger.info('No countries yet: loading countries, zones and tax rates', 'ReferenceData');
            const populator = this.moduleRef.get(Populator, { strict: false });
            await populator.populateInitialData({ ...referenceData, shippingMethods: [], paymentMethods: [], collections: [] });
        } finally {
            await runner.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
            await runner.release();
        }
    }
}
