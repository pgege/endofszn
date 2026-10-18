import type { CSSProperties, ImgHTMLAttributes } from 'react';
import { getKitConfig } from '../config.js';
import type { Asset } from '../shop/types.js';

export const DEFAULT_WIDTHS = [320, 480, 640, 960, 1280, 1600, 2000];

export function assetPath(preview: string): string {
  const path = preview.replace(/^https?:\/\/[^/]+/, '');
  return `${getKitConfig().assetOrigin}${path}`;
}

export function assetUrl(asset: Pick<Asset, 'preview'> | string, width?: number, height?: number): string {
  const preview = typeof asset === 'string' ? asset : asset.preview;
  const params = new URLSearchParams({ format: 'webp' });
  if (width) params.set('w', String(width));
  if (height) {
    params.set('h', String(height));
    params.set('mode', 'crop');
  }
  return `${assetPath(preview)}?${params}`;
}

export function assetSrcSet(asset: Pick<Asset, 'preview'>, widths: number[] = DEFAULT_WIDTHS, aspect?: number): string {
  return widths.map(width => `${assetUrl(asset, width, aspect ? Math.round(width / aspect) : undefined)} ${width}w`).join(', ');
}

export type ImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet' | 'width' | 'height'> & {
  asset: Asset;
  alt: string;
  sizes?: string;
  widths?: number[];
  aspect?: number;
  priority?: boolean;
};

export function Image({ asset, alt, sizes = '100vw', widths = DEFAULT_WIDTHS, aspect, priority = false, style, ...rest }: ImageProps) {
  const ratio = aspect ?? (asset.width && asset.height ? asset.width / asset.height : undefined);
  const baseWidth = widths[Math.min(widths.length - 1, 3)];
  const focal: CSSProperties = asset.focalPoint ? { objectPosition: `${Math.round(asset.focalPoint.x * 100)}% ${Math.round(asset.focalPoint.y * 100)}%` } : {};
  return (
    <img
      {...rest}
      alt={alt}
      src={assetUrl(asset, baseWidth, aspect ? Math.round(baseWidth / aspect) : undefined)}
      srcSet={assetSrcSet(asset, widths, aspect)}
      sizes={sizes}
      width={ratio ? baseWidth : undefined}
      height={ratio ? Math.round(baseWidth / ratio) : undefined}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding={priority ? 'sync' : 'async'}
      style={{ ...focal, ...style }}
    />
  );
}
