import { parseDesign } from '@endofszn/storefront-design';
import { Injectable } from '@nestjs/common';
import { EventBus, ID, idsAreEqual, RequestContext, TransactionalConnection, UserInputError } from '@vendure/core';
import { StorefrontAnalyticsService, Traffic } from '../../analytics/services/storefront-analytics.service';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { StoreDesignEvent } from '../design.events';
import { StoreDesign } from '../entities/store-design.entity';
import { StoreDesignExperiment } from '../entities/store-design-experiment.entity';
import { StoreDesignRevision } from '../entities/store-design-revision.entity';
import { DETECTABLE_LIFT, MAX_TEST_WEEKS, verdictOf, visitorsNeeded } from './experiment-maths';
import { StoreDesignService, StoreDesignView } from './store-design.service';

const HISTORY_DAYS = 28;
const MIN_VISITORS = 100;

export interface ExperimentReadiness {
    canStart: boolean;
    weeklyVisitors: number;
    conversionRate: number | null;
    visitorsNeeded: number | null;
    weeksNeeded: number | null;
    reason: string;
}

const armOf = (revision: StoreDesignRevision, traffic: Traffic) => ({
    revision,
    visitors: traffic.visitors,
    orders: traffic.buyers,
    conversionRate: traffic.visitors ? traffic.buyers / traffic.visitors : null,
});

@Injectable()
export class DesignExperimentService {
    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
        private analytics: StorefrontAnalyticsService,
        private designs: StoreDesignService,
    ) {}

    async readiness(ctx: RequestContext): Promise<ExperimentReadiness> {
        const channel = storeChannelOf(ctx);
        const { visitors, buyers } = await this.analytics.traffic(ctx, channel.id, HISTORY_DAYS);
        const weeklyVisitors = Math.round(visitors / (HISTORY_DAYS / 7));
        const none = {
            canStart: false,
            weeklyVisitors,
            conversionRate: null,
            visitorsNeeded: null,
            weeksNeeded: null,
        };
        if (!visitors) {
            return {
                ...none,
                reason: 'No visits were recorded in the last 4 weeks. Where consent is needed, only visitors who allow analytics count.',
            };
        }
        if (!buyers) {
            return {
                ...none,
                conversionRate: 0,
                reason: 'No recorded visit led to an order in the last 4 weeks, so there is nothing to compare yet.',
            };
        }
        const conversionRate = buyers / visitors;
        if (visitors < MIN_VISITORS) {
            return {
                ...none,
                conversionRate,
                reason: `Only ${visitors} visit${visitors === 1 ? ' was' : 's were'} recorded in the last 4 weeks, too few to test. Compare before and after instead.`,
            };
        }
        const needed = visitorsNeeded(conversionRate);
        if (!Number.isFinite(needed)) {
            return { ...none, conversionRate, reason: 'Almost every visit leads to an order, so a test has nothing to improve. Compare before and after instead.' };
        }
        const weeksNeeded = Math.ceil((2 * needed) / Math.max(weeklyVisitors, 1));
        const canStart = weeksNeeded <= MAX_TEST_WEEKS;
        const lift = `${Math.round(DETECTABLE_LIFT * 100)}%`;
        return {
            canStart,
            weeklyVisitors,
            conversionRate,
            visitorsNeeded: needed,
            weeksNeeded,
            reason: canStart
                ? `A test needs about ${needed} visitors for each version to tell a ${lift} change apart: about ${weeksNeeded} week${weeksNeeded === 1 ? '' : 's'} at ${weeklyVisitors} visitors a week.`
                : `A test needs about ${needed} visitors for each version to tell a ${lift} change apart; at ${weeklyVisitors} visitors a week that's about ${weeksNeeded} weeks, longer than the ${MAX_TEST_WEEKS}-week limit. Compare before and after instead.`,
        };
    }

    async current(ctx: RequestContext) {
        const channel = storeChannelOf(ctx);
        const experiment = await this.connection.getRepository(ctx, StoreDesignExperiment).findOne({
            where: { channelId: channel.id },
            order: { createdAt: 'DESC' },
        });
        if (!experiment) return null;
        const revisions = this.connection.getRepository(ctx, StoreDesignRevision);
        const [control, variant] = await Promise.all([
            revisions.findOneOrFail({ where: { id: experiment.controlRevisionId } }),
            revisions.findOneOrFail({ where: { id: experiment.variantRevisionId } }),
        ]);
        const days = Math.min(Math.ceil(((experiment.stoppedAt ?? new Date()).getTime() - experiment.startedAt.getTime()) / 86_400_000) + 1, 90);
        const [a, b] = await Promise.all([
            this.analytics.traffic(ctx, channel.id, days, experiment.id, 'a'),
            this.analytics.traffic(ctx, channel.id, days, experiment.id, 'b'),
        ]);
        const rateA = a.visitors ? a.buyers / a.visitors : 0;
        return {
            ...experiment,
            control: armOf(control, a),
            variant: armOf(variant, b),
            verdict: verdictOf(a, b, experiment.visitorsNeeded),
            lift: rateA && b.visitors ? (b.buyers / b.visitors - rateA) / rateA : null,
        };
    }

    async start(ctx: RequestContext, revisionId: ID) {
        const channel = storeChannelOf(ctx);
        const design = await this.connection
            .getRepository(ctx, StoreDesign)
            .createQueryBuilder('design')
            .setLock('pessimistic_write')
            .where('design.channelId = :channelId', { channelId: channel.id })
            .getOne();
        if (!design?.publishedRevisionId) {
            throw new UserInputError('Publish a design before testing another one against it');
        }
        if (design.scheduledRevisionId) {
            throw new UserInputError('Cancel the scheduled publish before starting a test');
        }
        if (idsAreEqual(design.publishedRevisionId, revisionId)) {
            throw new UserInputError('Choose a revision other than the live one');
        }
        const revisions = this.connection.getRepository(ctx, StoreDesignRevision);
        const variant = await revisions.findOne({
            where: { id: revisionId, channelId: channel.id },
        });
        if (!variant) {
            throw new UserInputError(`Design revision ${String(revisionId)} isn't in this store`);
        }
        if (parseDesign(variant.document).errors.length) {
            throw new UserInputError(`Design revision ${variant.number} no longer fits the section library; save it again first`);
        }
        const experiments = this.connection.getRepository(ctx, StoreDesignExperiment);
        if (
            await experiments.exists({
                where: { channelId: channel.id, status: 'running' },
            })
        ) {
            throw new UserInputError('A design test is already running. Stop it first');
        }
        const readiness = await this.readiness(ctx);
        if (!readiness.canStart || !readiness.visitorsNeeded) {
            throw new UserInputError(readiness.reason);
        }
        const control = await revisions.findOneOrFail({
            where: { id: design.publishedRevisionId },
        });
        await experiments.save(
            new StoreDesignExperiment({
                channelId: channel.id,
                controlRevisionId: control.id,
                variantRevisionId: variant.id,
                status: 'running',
                visitorsNeeded: readiness.visitorsNeeded,
                startedAt: new Date(),
                stoppedAt: null,
                outcome: null,
            }),
        );
        await this.eventBus.publish(
            new StoreDesignEvent(ctx, channel, 'test-started', { id: variant.id, number: variant.number }, [], ctx.activeUserId, {
                previousNumber: control.number,
            }),
        );
        return this.current(ctx);
    }

    async stop(ctx: RequestContext, publishVariant: boolean): Promise<StoreDesignView> {
        const channel = storeChannelOf(ctx);
        await this.connection
            .getRepository(ctx, StoreDesign)
            .createQueryBuilder('design')
            .setLock('pessimistic_write')
            .where('design.channelId = :channelId', { channelId: channel.id })
            .getOne();
        const experiments = this.connection.getRepository(ctx, StoreDesignExperiment);
        const experiment = await experiments.findOne({
            where: { channelId: channel.id, status: 'running' },
        });
        if (!experiment) {
            throw new UserInputError('No design test is running');
        }
        const variant = await this.connection.getRepository(ctx, StoreDesignRevision).findOneOrFail({ where: { id: experiment.variantRevisionId } });
        experiment.status = 'stopped';
        experiment.stoppedAt = new Date();
        experiment.outcome = publishVariant ? 'variant' : 'control';
        await experiments.save(experiment);
        await this.eventBus.publish(
            new StoreDesignEvent(ctx, channel, 'test-stopped', { id: variant.id, number: variant.number }, [], ctx.activeUserId, {
                outcome: publishVariant ? `revision ${variant.number} is now live` : 'the live design stays',
            }),
        );
        return publishVariant ? this.designs.publish(ctx, variant.id) : this.designs.forStore(ctx);
    }
}
