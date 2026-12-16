import { Injectable } from '@nestjs/common';
import { ID, TransactionalConnection, UserInputError } from '@vendure/core';
import { MoreThan } from 'typeorm';
import { WebResearchKind, WebResearchUse } from '../entities/web-research-use.entity';

const LIMITS: Record<WebResearchKind, { variable: string; fallback: number; noun: string }> = {
    search: { variable: 'WEB_SEARCHES_PER_STORE_PER_DAY', fallback: 200, noun: 'web searches' },
    page: { variable: 'WEB_PAGES_PER_STORE_PER_DAY', fallback: 300, noun: 'pages opened' },
};

/** The store's daily web research limits, counted in the database so they hold across commerce tasks. */
@Injectable()
export class WebUsageService {
    constructor(private connection: TransactionalConnection) {}

    async use(channelId: ID, kind: WebResearchKind): Promise<void> {
        const limit = LIMITS[kind];
        const perDay = Number(process.env[limit.variable] || limit.fallback);
        const used = await this.connection.rawConnection
            .getRepository(WebResearchUse)
            .count({ where: { channelId, kind, createdAt: MoreThan(new Date(Date.now() - 24 * 3600 * 1000)) } });
        if (used >= perDay) {
            throw new UserInputError(`This store has used its ${perDay} ${limit.noun} for today. It can do more tomorrow.`);
        }
        await this.connection.rawConnection.getRepository(WebResearchUse).save(new WebResearchUse({ channelId, kind }));
    }
}
