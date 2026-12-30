import { Body, Container, Head, Html, Link, Preview, Section, Text } from '@react-email/components';
import { render as renderEmail } from '@react-email/render';
import { BlockView, type BlockContext } from './blocks/blocks';
import type { EmailTemplate } from './document';
import { applyMergeTags, type MergeMode } from './merge-tags';
import { colourOf, themeOf, type EmailBrand } from './theme';

/** The footer every email gets. Marketing email always shows the postal address and an unsubscribe link (the law). */
export type Footer =
  | { kind: 'transactional'; businessAddress: string | null; reason: string }
  | { kind: 'marketing'; businessAddress: string; reason: string; unsubscribeUrl: string; preferencesUrl: string | null };

export interface RenderInput {
  template: EmailTemplate;
  brand: EmailBrand | null;
  /** The name shown in the header and footer: the store, or EndofSzn for platform email. */
  senderName: string;
  /** Values for merge tags and data blocks: the event's payload plus `recipient`, `store` and `event`. */
  data: Record<string, unknown>;
  /** Store Asset ids to absolute picture addresses. */
  assets?: Record<string, string>;
  /** Where dashboard paths (`/dashboard/...`) point. */
  adminOrigin: string;
  footer: Footer;
  /** `mailgun` writes recipient variables for paths under `recipientPaths`, for campaign batches. */
  mergeMode?: MergeMode;
  recipientPaths?: string[];
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const SAFE_LINK = /^(https?:|mailto:|tel:|%recipient\.)/i;
const PADDING = { none: '0', small: '12px 24px', medium: '24px 32px', large: '40px 32px' } as const;

export async function render(input: RenderInput): Promise<RenderedEmail> {
  const theme = themeOf(input.brand);
  const mode = input.mergeMode ?? 'values';
  const text = (value: string) => applyMergeTags(value, input.data, mode, input.recipientPaths);
  const href = (value: string) => {
    const merged = text(value).trim();
    const absolute = merged.startsWith('/') ? `${input.adminOrigin.replace(/\/$/, '')}${merged}` : merged;
    return SAFE_LINK.test(absolute) ? absolute : '#';
  };
  const ctx: BlockContext = { theme, storeName: input.senderName, data: input.data, assets: input.assets ?? {}, text, href };
  const { document } = input.template;
  const preheader = document.settings.preheader ? text(document.settings.preheader) : undefined;
  const small = { fontFamily: theme.bodyFont, fontSize: 12, lineHeight: '1.5', color: theme.muted, margin: '0 0 6px' };

  const email = (
    <Html lang="en">
      <Head />
      {preheader ? <Preview>{preheader}</Preview> : null}
      <Body style={{ backgroundColor: colourOf(theme, document.settings.background, theme.paper), margin: 0, padding: '24px 0' }}>
        <Container style={{ maxWidth: 600, width: '100%', backgroundColor: colourOf(theme, document.settings.contentBackground, theme.surface), borderRadius: theme.radius }}>
          {document.sections.map((section, sectionIndex) => (
            <Section key={sectionIndex} style={{ backgroundColor: section.style.background ? colourOf(theme, section.style.background, theme.surface) : undefined, padding: PADDING[section.style.padding] }}>
              {section.columns.length === 1 ? (
                section.columns[0].blocks.map((block, blockIndex) => <BlockView key={blockIndex} block={block} ctx={ctx} />)
              ) : (
                <table role="presentation" width="100%" cellPadding={0} cellSpacing={0}>
                  <tbody>
                    <tr>
                      {section.columns.map((column, columnIndex) => (
                        <td key={columnIndex} width={`${column.width ?? Math.floor(100 / section.columns.length)}%`} style={{ verticalAlign: 'top', padding: '0 8px' }}>
                          {column.blocks.map((block, blockIndex) => (
                            <BlockView key={blockIndex} block={block} ctx={ctx} />
                          ))}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              )}
            </Section>
          ))}
        </Container>
        <Container style={{ maxWidth: 600, width: '100%', padding: '16px 32px', textAlign: 'center' }}>
          <Text style={small}>{text(input.footer.reason)}</Text>
          <Text style={small}>
            {input.senderName}
            {input.footer.businessAddress ? ` · ${input.footer.businessAddress}` : ''}
          </Text>
          {input.footer.kind === 'marketing' ? (
            <Text style={small}>
              <Link href={input.footer.unsubscribeUrl} style={{ color: theme.muted, textDecoration: 'underline' }}>
                Unsubscribe
              </Link>
              {input.footer.preferencesUrl ? (
                <>
                  {' · '}
                  <Link href={input.footer.preferencesUrl} style={{ color: theme.muted, textDecoration: 'underline' }}>
                    Email preferences
                  </Link>
                </>
              ) : null}
            </Text>
          ) : null}
        </Container>
      </Body>
    </Html>
  );

  const [html, plain] = await Promise.all([renderEmail(email), renderEmail(email, { plainText: true })]);
  return { subject: text(input.template.subject), html, text: plain };
}
