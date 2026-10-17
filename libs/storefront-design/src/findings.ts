import { z } from 'zod';

export const findingSchema = z.strictObject({
    issue: z.string().trim().min(1).max(300),
    where: z.string().trim().max(200).optional(),
    sectionId: z.string().max(40).optional(),
    evidence: z.enum(['check', 'rule', 'analytics', 'benchmark', 'simulation']),
    source: z.string().trim().min(1).max(200),
    severity: z.enum(['blocker', 'major', 'minor']),
    confidence: z.enum(['high', 'medium', 'low']),
    suggestion: z.string().trim().min(1).max(400),
});

export const reviewSchema = z.strictObject({
    summary: z.string().trim().min(1).max(400),
    findings: z.array(findingSchema).max(8),
});

export type DesignFinding = z.infer<typeof findingSchema>;
export type DesignReview = z.infer<typeof reviewSchema>;

const SEVERITY_ORDER: Record<DesignFinding['severity'], number> = { blocker: 0, major: 1, minor: 2 };
const EVIDENCE_ORDER: Record<DesignFinding['evidence'], number> = { check: 0, rule: 1, analytics: 2, benchmark: 3, simulation: 4 };

export function rankFindings(findings: DesignFinding[]): DesignFinding[] {
    return [...findings].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || EVIDENCE_ORDER[a.evidence] - EVIDENCE_ORDER[b.evidence]);
}
