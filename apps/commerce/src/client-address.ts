import type { Request } from 'express';

/**
 * The shopper's own address. On AWS every request comes through CloudFront (the load balancer only accepts
 * CloudFront's origin-facing addresses), which sets `CloudFront-Viewer-Address` to the viewer's `ip:port` and never
 * passes on one a client sent, so it can be trusted; `req.ip` there is CloudFront's or the load balancer's. Locally
 * there's no proxy and `req.ip` is the browser's.
 */
export function clientAddress(
  req: Pick<Request, 'ip' | 'header'> | undefined,
): string | undefined {
  const viewer = req?.header('cloudfront-viewer-address');
  if (viewer) {
    // IPv4 "1.2.3.4:5678" or IPv6 "2001:db8::1:5678": the port is after the last colon.
    return viewer.slice(0, viewer.lastIndexOf(':')) || viewer;
  }
  return req?.ip;
}
