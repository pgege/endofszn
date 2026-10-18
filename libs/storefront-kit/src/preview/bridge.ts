import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { isPreview } from '../config.js';

export const ROUTE_EVENT = 'endofszn:route';

export function PreviewBridge() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    if (isPreview()) window.dispatchEvent(new CustomEvent(ROUTE_EVENT, { detail: { pathname, search } }));
  }, [pathname, search]);
  return null;
}
