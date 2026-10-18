import type { Deployment, Routing } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { EventBus, RequestContext, UserInputError } from '@vendure/core';
import { StudioDesignAction, StudioDesignEvent } from '../studio.events';
import { StudioAccessService } from './studio-access.service';
import { StudioClient } from './studio-client';

const date = (value: string | null) => (value ? new Date(value) : null);
const toDeployment = (deployment: Deployment) => ({
    ...deployment,
    design: deployment.designId,
    author: deployment.actor,
    createdAt: new Date(deployment.createdAt),
    finishedAt: date(deployment.finishedAt),
    renderedAt: date(deployment.renderedAt),
});
const toRouting = (routing: Routing) => ({
    ...routing,
    live: routing.live ? toDeployment(routing.live) : null,
    previous: routing.previous ? toDeployment(routing.previous) : null,
    updatedAt: date(routing.updatedAt),
});

@Injectable()
export class StudioDeploymentService {
    constructor(
        private client: StudioClient,
        private access: StudioAccessService,
        private eventBus: EventBus,
    ) {}

    async list(ctx: RequestContext, design?: string | null, take?: number | null) {
        const store = this.access.assertView(ctx);
        if (design) await this.access.design(ctx, design);
        return (await this.client.deployments(store.code, design, Math.min(Math.max(take ?? 20, 1), 100))).map(toDeployment);
    }

    async routing(ctx: RequestContext) {
        const store = this.access.assertView(ctx);
        return toRouting(await this.client.routing(store.code));
    }

    async deploy(ctx: RequestContext, design: string, version?: number | null) {
        const store = this.access.assertEdit(ctx);
        await this.access.design(ctx, design);
        const deployment = await this.client.deploy(store.code, design, { actor: await this.access.actor(ctx), version });
        await this.announce(ctx, 'deployed', deployment);
        return toDeployment(deployment);
    }

    async setLive(ctx: RequestContext, deploymentId: string) {
        const store = this.access.assertEdit(ctx);
        if (!/^[0-9a-f-]{36}$/.test(deploymentId)) throw new UserInputError('This store has no such deployment.');
        const routing = await this.client.setLive(store.code, { actor: await this.access.actor(ctx), deployment: deploymentId });
        if (routing.live) await this.announce(ctx, 'set-live', routing.live);
        return toRouting(routing);
    }

    async rollBack(ctx: RequestContext) {
        const store = this.access.assertEdit(ctx);
        const before = await this.client.routing(store.code);
        const routing = await this.client.rollBack(store.code, { actor: await this.access.actor(ctx) });
        const target = routing.live ? `version ${routing.live.version} of ${routing.live.designName}` : 'the standard storefront';
        const subject = routing.live ?? before.live;
        if (subject) await this.announce(ctx, 'rolled-back', subject, target);
        return toRouting(routing);
    }

    private announce(ctx: RequestContext, action: StudioDesignAction, deployment: Deployment, message?: string) {
        return this.eventBus.publish(
            new StudioDesignEvent(ctx, ctx.channel, action, { id: deployment.designId, name: deployment.designName }, { version: deployment.version, deployment: deployment.id, message: message ?? null }),
        );
    }
}
