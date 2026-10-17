import { EmailEventListener } from '@vendure/email-plugin';
import { StoreDesignReviewEvent } from '../design.events';

const SEVERITY_LABELS = { blocker: 'Blocking', major: 'Important', minor: 'Minor' } as const;

export const designBriefEmailHandler = new EmailEventListener('design-brief')
    .on(StoreDesignReviewEvent)
    .filter(event => event.review.source === 'weekly' && event.recipients.length > 0)
    .setRecipient(event => event.recipients.join(','))
    .setFrom('{{ fromAddress }}')
    .setSubject('Your weekly storefront check for {{ storeName }}')
    .setTemplateVars(event => ({
        storeName: event.storeName,
        summary: event.review.summary,
        findings: event.review.findings.slice(0, 5).map(finding => ({
            severity: SEVERITY_LABELS[finding.severity],
            issue: finding.issue,
            suggestion: finding.suggestion,
        })),
        link: `${(process.env.ADMIN_ORIGIN ?? 'http://admin.localhost:4200').replace(/\/+$/, '')}/dashboard/design`,
    }));
