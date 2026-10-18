import { KitRoot, kitClientLoader, kitLoader } from '@endofszn/storefront-kit';
import type { ReactNode } from 'react';
import { isRouteErrorResponse, Links, Meta, Outlet, Scripts, ScrollRestoration } from 'react-router';
import type { Route } from './+types/root';
import { ConsentBanner } from './components/consent-banner';
import { content } from './content';
import { SiteLayout } from './layout';
import './styles/app.css';

export const loader = kitLoader;
export const clientLoader = kitClientLoader;

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta httpEquiv="Content-Security-Policy" content={CSP} />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App({ loaderData }: Route.ComponentProps) {
  return (
    <KitRoot data={loaderData} content={content} consent={<ConsentBanner />}>
      <SiteLayout>
        <Outlet />
      </SiteLayout>
    </KitRoot>
  );
}

export function HydrateFallback() {
  return null;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <main className="site py-24">
      <title>{notFound ? 'Page not found' : 'Something went wrong'}</title>
      <meta name="robots" content="noindex" />
      <h1 className="text-4xl">{notFound ? 'Page not found' : 'Something went wrong'}</h1>
      <p className="text-muted-foreground mt-4">
        <a href="/" className="underline underline-offset-4">
          Back to the shop
        </a>
      </p>
    </main>
  );
}
