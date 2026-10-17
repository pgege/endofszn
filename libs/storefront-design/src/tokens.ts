import { z } from 'zod';

export const FONT_STACKS = {
    Inter: '"Inter", system-ui, sans-serif',
    'System UI': 'system-ui, -apple-system, "Segoe UI", sans-serif',
    Georgia: 'Georgia, "Times New Roman", serif',
    Rounded: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
    Monospace: 'ui-monospace, "SF Mono", Menlo, monospace',
} as const;

export type FontName = keyof typeof FONT_STACKS;

const FONT_NAMES = Object.keys(FONT_STACKS) as [FontName, ...FontName[]];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex colour such as #EA580C');
const description = z.string().max(200).optional();

const colorToken = z.strictObject({ $type: z.literal('color').default('color'), $value: hex, $description: description }).describe('A DTCG colour token');

const fontToken = z
    .strictObject({ $type: z.literal('fontFamily').default('fontFamily'), $value: z.enum(FONT_NAMES), $description: description })
    .describe('A DTCG font family token, one of the fonts the storefront ships');

const radiusToken = z
    .strictObject({
        $type: z.literal('dimension').default('dimension'),
        $value: z
            .string()
            .regex(/^\d{1,2}px$/, 'Use a size in pixels such as 8px')
            .refine(value => parseInt(value, 10) <= 24, 'Corners can be rounded up to 24px'),
        $description: description,
    })
    .describe('A DTCG dimension token');

export const tokensSchema = z
    .strictObject({
        color: z.strictObject({
            primary: colorToken.describe('Buttons, links and highlights'),
            background: colorToken
                .optional()
                .describe("The page background. Set it with text to fix the colour scheme; otherwise the shopper's light or dark mode applies"),
            text: colorToken.optional().describe('Body text, set together with background'),
        }),
        font: z.strictObject({ heading: fontToken.optional(), body: fontToken.optional() }).default({}),
        radius: z.strictObject({ base: radiusToken.optional() }).default({}),
    })
    .superRefine((tokens, issues) => {
        const { background, text } = tokens.color;
        if (!background !== !text) {
            issues.addIssue({ code: 'custom', path: ['color', background ? 'text' : 'background'], message: 'Set the background and text colours together' });
        } else if (background && text && contrast(background.$value, text.$value) < 4.5) {
            issues.addIssue({
                code: 'custom',
                path: ['color', 'text'],
                message: `The text needs a contrast of at least 4.5:1 with the background (it is ${contrast(background.$value, text.$value).toFixed(1)}:1)`,
            });
        }
    });

export type DesignTokens = z.infer<typeof tokensSchema>;

function channel(value: number): number {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(color: string): number {
    const n = parseInt(color.slice(1), 16);
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrast(a: string, b: string): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
}

export function readableOn(color: string): '#ffffff' | '#0a0a0a' {
    return contrast(color, '#ffffff') >= contrast(color, '#0a0a0a') ? '#ffffff' : '#0a0a0a';
}
