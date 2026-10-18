import { DesignFinding, rankFindings } from '@endofszn/storefront-design';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { Channel, EventBus, ID, JobQueue, JobQueueService, RequestContext, RequestContextService, TransactionalConnection, UserInputError } from '@vendure/core';
import { IsNull, Not } from 'typeorm';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { StoreDomain } from '../../stores/entities/store-domain.entity';
import { addressOf, storefrontUrlFor } from '../../stores/services/store-domain.service';
import { storeNameOf } from '../../stores/services/store-profile.service';
import { StoreTeamService } from '../../team/services/store-team.service';
import { StoreDesignReviewEvent } from '../design.events';
import { StoreDesign } from '../entities/store-design.entity';
import { DesignReviewSource, StoreDesignReview } from '../entities/store-design-review.entity';
import { StoreDesignRevision } from '../entities/store-design-revision.entity';

interface DeviceAudit {
    device: 'desktop' | 'mobile';
    status: number | null;
    notFound: boolean;
    accessibility: Array<{ rule: string; impact: string | null; help: string; count: number }>;
    performance: { lcpMs: number; cls: number; tbtMs: number; withinBudget: { lcpMs: boolean; cls: boolean; tbtMs: boolean } };
}

interface PageAudit {
    url: string;
    conditions: string;
    devices: DeviceAudit[];
    links: { checked: number; broken: Array<{ href: string; reason: string }> };
}

const SUGGESTIONS: Record<string, string> = {
    'color-contrast': 'Raise the contrast: a darker primary colour, or a calmer image behind text',
    'image-alt': 'Describe the image in its section (imageAlt), or leave it out if it is only decoration',
    'link-name': 'Give the link visible text that says where it goes',
    'button-name': 'Give the button a label',
    'heading-order': 'Use headings in order, with one main heading on the page',
    'page-has-heading-one': 'Give the page one main heading',
    'target-size': 'Make buttons and links at least 24 pixels square on phones',
};

const SEVERITIES: Record<string, DesignFinding['severity']> = { critical: 'blocker', serious: 'major' };

export function findingsOf(audit: PageAudit): DesignFinding[] {
    const findings: DesignFinding[] = [];
    const rules = new Map<string, { help: string; impact: string | null; devices: string[] }>();
    for (const device of audit.devices) {
        for (const issue of device.accessibility) {
            const known = rules.get(issue.rule) ?? { help: issue.help, impact: issue.impact, devices: [] };
            known.devices.push(device.device === 'mobile' ? 'phones' : 'desktops');
            rules.set(issue.rule, known);
        }
    }
    for (const [rule, issue] of rules) {
        findings.push({
            issue: issue.help,
            where: `On ${issue.devices.join(' and ')}`,
            evidence: 'check',
            source: `axe ${rule}`,
            severity: SEVERITIES[issue.impact ?? ''] ?? 'minor',
            confidence: 'high',
            suggestion: SUGGESTIONS[rule] ?? `Fix it as axe describes: ${issue.help}`,
        });
    }
    const phone = audit.devices.find(device => device.device === 'mobile') ?? audit.devices[0];
    const confidence: DesignFinding['confidence'] = /unthrottled/i.test(audit.conditions) ? 'low' : 'high';
    if (phone && !phone.performance.withinBudget.lcpMs) {
        findings.push({
            issue: `The main content takes ${(phone.performance.lcpMs / 1000).toFixed(1)} s to show on a phone (the budget is 2.5 s)`,
            evidence: 'check',
            source: 'lab LCP',
            severity: phone.performance.lcpMs > 4000 ? 'blocker' : 'major',
            confidence,
            suggestion: 'Use a smaller or simpler hero image, or lead with a text hero',
        });
    }
    if (phone && !phone.performance.withinBudget.cls) {
        findings.push({
            issue: `The page moves as it loads (layout shift ${phone.performance.cls}, the budget is 0.1)`,
            evidence: 'check',
            source: 'lab CLS',
            severity: 'major',
            confidence,
            suggestion: 'Give images and banners a fixed size so the page doesn’t jump',
        });
    }
    if (phone && !phone.performance.withinBudget.tbtMs) {
        findings.push({
            issue: `The page is busy for ${phone.performance.tbtMs} ms before it responds (the budget is 200 ms)`,
            evidence: 'check',
            source: 'lab Total Blocking Time',
            severity: 'minor',
            confidence,
            suggestion: 'Usually code rather than design; fewer sections on the home page can help',
        });
    }
    for (const link of audit.links.broken) {
        findings.push({
            issue: `The link to ${link.href} ${link.reason}`,
            evidence: 'check',
            source: 'link check',
            severity: 'major',
            confidence: 'high',
            suggestion: 'Point it at a page that exists, or remove it',
        });
    }
    return rankFindings(findings).slice(0, 8);
}

function summaryOf(findings: DesignFinding[]): string {
    if (!findings.length) return 'The fixed checks found nothing to fix.';
    const blockers = findings.filter(finding => finding.severity === 'blocker').length;
    const major = findings.filter(finding => finding.severity === 'major').length;
    const parts = [blockers && `${blockers} blocking`, major && `${major} important`, findings.length - blockers - major && `${findings.length - blockers - major} minor`].filter(Boolean);
    return `${findings.length} thing${findings.length === 1 ? '' : 's'} to fix: ${parts.join(', ')}.`;
}

@Injectable()
export class DesignReviewService implements OnModuleInit {
    private weekly: JobQueue<{ channelId: ID }>;

    constructor(
        private connection: TransactionalConnection,
        private eventBus: EventBus,
        private requestContexts: RequestContextService,
        private team: StoreTeamService,
        private jobQueues: JobQueueService,
    ) {}

    async onModuleInit(): Promise<void> {
        this.weekly = await this.jobQueues.createQueue({
            name: 'weekly-design-review',
            process: async job => {
                const channel = await this.connection.rawConnection.getRepository(Channel).findOne({ where: { id: job.data.channelId } });
                if (!channel) return;
                const ctx = await this.requestContexts.create({ apiType: 'admin', channelOrToken: channel });
                await this.run(ctx, 'weekly');
            },
        });
    }

    async latest(ctx: RequestContext, take = 5): Promise<StoreDesignReview[]> {
        const channel = storeChannelOf(ctx);
        return this.connection.getRepository(ctx, StoreDesignReview).find({
            where: { channelId: channel.id },
            order: { createdAt: 'DESC' },
            take: Math.min(Math.max(take, 1), 20),
        });
    }

    async run(ctx: RequestContext, source: DesignReviewSource): Promise<StoreDesignReview> {
        const channel = storeChannelOf(ctx);
        const design = await this.connection.getRepository(ctx, StoreDesign).findOne({ where: { channelId: channel.id } });
        const live = design?.publishedRevisionId
            ? await this.connection.getRepository(ctx, StoreDesignRevision).findOne({ where: { id: design.publishedRevisionId } })
            : null;
        const domain = await this.connection.getRepository(ctx, StoreDomain).findOne({ where: { channelId: channel.id, primary: true } });
        const url = `${storefrontUrlFor(domain ? addressOf(domain.hostname) : channel.code)}/`;
        const audit = await this.audit(url);
        const findings = findingsOf(audit);
        const review = await this.connection.getRepository(ctx, StoreDesignReview).save(
            new StoreDesignReview({ channelId: channel.id, revisionNumber: live?.number ?? null, url, summary: summaryOf(findings), findings, source }),
        );
        const owners = source === 'weekly' ? (await this.team.team(ctx)).members.filter(member => member.role === 'OWNER').map(member => member.emailAddress) : [];
        await this.eventBus.publish(new StoreDesignReviewEvent(ctx, channel, review, owners, storeNameOf(channel)));
        return review;
    }

    async runWeekly(): Promise<{ queued: number }> {
        const designs = await this.connection.rawConnection
            .getRepository(StoreDesign)
            .find({ select: { channelId: true }, where: { publishedRevisionId: Not(IsNull()) } });
        for (const design of designs) await this.weekly.add({ channelId: design.channelId });
        return { queued: designs.length };
    }

    private async audit(url: string): Promise<PageAudit> {
        const base = (process.env.STUDIO_INTERNAL_URL ?? 'http://localhost:3105').replace(/\/+$/, '');
        let response: Response;
        try {
            response = await fetch(`${base}/internal/review/audit`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-internal-key': process.env.COMMERCE_INTERNAL_KEY ?? '' },
                body: JSON.stringify({ url, devices: ['mobile', 'desktop'] }),
                signal: AbortSignal.timeout(180_000),
            });
        } catch {
            throw new UserInputError("The storefront checks couldn't run right now. Try again in a few minutes.");
        }
        if (!response.ok) {
            throw new UserInputError(`The storefront checks couldn't run (${response.status}). Try again in a few minutes.`);
        }
        return (await response.json()) as PageAudit;
    }
}
