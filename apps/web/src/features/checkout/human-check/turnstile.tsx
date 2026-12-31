import { useEffect, useRef } from 'react';
import type { HumanCheckWidgetProps } from './index';

const SCRIPT =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (widgetId: string) => void;
};

let loading: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  const ready = (window as { turnstile?: Turnstile }).turnstile;
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () =>
      resolve((window as unknown as { turnstile: Turnstile }).turnstile);
    script.onerror = () => {
      loading = null;
      reject(new Error('The check couldn’t load'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Cloudflare Turnstile's widget. Its origin must be in the checkout host's CSP (`HUMAN_CHECK_ORIGINS`). */
export default function TurnstileWidget({
  siteKey,
  onToken,
}: HumanCheckWidgetProps) {
  const element = useRef<HTMLDivElement>(null);
  const latest = useRef(onToken);
  latest.current = onToken;

  useEffect(() => {
    let widgetId: string | undefined;
    let gone = false;
    loadTurnstile()
      .then((turnstile) => {
        if (gone || !element.current) return;
        widgetId = turnstile.render(element.current, {
          sitekey: siteKey,
          callback: (token: string) => latest.current(token),
          'expired-callback': () => latest.current(null),
          'error-callback': () => latest.current(null),
        });
      })
      .catch(() => latest.current(null));
    return () => {
      gone = true;
      if (widgetId)
        (window as unknown as { turnstile: Turnstile }).turnstile.remove(
          widgetId,
        );
    };
  }, [siteKey]);

  return <div ref={element} />;
}
