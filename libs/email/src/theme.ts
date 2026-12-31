import { FONT_STACKS, readableOn, type FontName } from '@endofszn/store-brand';
import type { Colour } from './document';

/** The store's brand as emails use it. Every field may be empty; defaults keep an unbranded email tidy. */
export interface EmailBrand {
  primary?: string | null;
  accent?: string | null;
  headingFont?: FontName | null;
  bodyFont?: FontName | null;
  radius?: string | null;
  logoUrl?: string | null;
}

export interface Theme {
  primary: string;
  accent: string;
  text: string;
  muted: string;
  paper: string;
  surface: string;
  border: string;
  headingFont: string;
  bodyFont: string;
  radius: string;
  logoUrl: string | null;
}

export function themeOf(brand: EmailBrand | null | undefined): Theme {
  const primary = brand?.primary ?? '#18181b';
  return {
    primary,
    accent: brand?.accent ?? primary,
    text: '#18181b',
    muted: '#6b7280',
    paper: '#f4f4f5',
    surface: '#ffffff',
    border: '#e4e4e7',
    headingFont: FONT_STACKS[brand?.headingFont ?? 'System UI'],
    bodyFont: FONT_STACKS[brand?.bodyFont ?? 'System UI'],
    radius: brand?.radius ?? '6px',
    logoUrl: brand?.logoUrl ?? null,
  };
}

export function colourOf(theme: Theme, value: Colour | undefined, fallback: string): string {
  if (!value) return fallback;
  switch (value) {
    case 'token:primary':
      return theme.primary;
    case 'token:accent':
      return theme.accent;
    case 'token:text':
      return theme.text;
    case 'token:muted':
      return theme.muted;
    case 'token:paper':
      return theme.paper;
    case 'token:surface':
      return theme.surface;
    default:
      return value;
  }
}

export const textOn = (background: string) => readableOn(background);
