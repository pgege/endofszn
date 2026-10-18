import type { ElementType, HTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router';
import { isPreview } from '../config.js';
import { Image } from '../image/image.js';
import type { FieldPath, ImageValue, LinkValue } from './define.js';
import { useContentField, type RegisteredContent } from './context.js';

const mark = (field: string, kind: string) => (isPreview() ? { 'data-content-field': field, 'data-content-kind': kind } : {});

export type TextProps = HTMLAttributes<HTMLElement> & { field: FieldPath<RegisteredContent, 'text'> | (string & {}); as?: ElementType };

export function Text({ field, as: Tag = 'span', ...rest }: TextProps) {
  const value = useContentField(field);
  return (
    <Tag {...rest} {...mark(field, 'text')}>
      {typeof value === 'string' ? value : ''}
    </Tag>
  );
}

export type ContentImageProps = {
  field: FieldPath<RegisteredContent, 'image'> | (string & {});
  className?: string;
  sizes?: string;
  widths?: number[];
  aspect?: number;
  priority?: boolean;
  'data-studio-source'?: string;
};

export function ContentImage({ field, className, 'data-studio-source': source, ...rest }: ContentImageProps) {
  const value = useContentField(field) as ImageValue | undefined;
  if (!value?.preview) {
    if (!isPreview()) return null;
    return (
      <div
        className={className}
        role="img"
        aria-label="No picture chosen yet"
        style={{ background: 'repeating-linear-gradient(45deg, #e7e5e4 0 12px, #f5f5f4 12px 24px)' }}
        data-studio-source={source}
        {...mark(field, 'image')}
      />
    );
  }
  return (
    <span style={{ display: 'contents' }} data-studio-source={source} {...mark(field, 'image')}>
      <Image asset={{ id: value.id ?? undefined, preview: value.preview, width: value.width, height: value.height, focalPoint: value.focalPoint }} alt={value.alt} className={className} {...rest} />
    </span>
  );
}

export type ContentLinkProps = Omit<HTMLAttributes<HTMLAnchorElement>, 'children'> & { field: FieldPath<RegisteredContent, 'link'> | (string & {}); children?: ReactNode };

export function ContentLink({ field, children, ...rest }: ContentLinkProps) {
  const value = useContentField(field) as LinkValue | undefined;
  if (!value) return null;
  const label = children ?? value.label;
  if (value.to.startsWith('/')) {
    return (
      <Link to={value.to} {...rest} {...mark(field, 'link')}>
        {label}
      </Link>
    );
  }
  return (
    <a href={value.to} {...rest} {...mark(field, 'link')} {...(value.to.startsWith('http') ? { rel: 'noopener' } : {})}>
      {label}
    </a>
  );
}
