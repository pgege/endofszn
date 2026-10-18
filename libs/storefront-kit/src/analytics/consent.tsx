import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { configureAnalytics, notCounted, saveConsent, storedConsent, track, type ConsentChoice, type FunnelEvent } from './tracker.js';

type ConsentValue = {
  required: boolean | null;
  choice: ConsentChoice | null;
  allowed: boolean;
  asking: boolean;
  choose: (choice: ConsentChoice) => void;
  reopen: () => void;
};

const ConsentContext = createContext<ConsentValue>({ required: null, choice: null, allowed: false, asking: false, choose: () => undefined, reopen: () => undefined });

const useClientLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function ConsentProvider({ required, children }: { required: boolean | null; children: ReactNode }) {
  const [choice, setChoice] = useState<ConsentChoice | null>(null);
  const [asking, setAsking] = useState(false);
  const [ready, setReady] = useState(false);

  useClientLayoutEffect(() => {
    setChoice(storedConsent());
    setReady(true);
  }, []);

  const allowed = choice === 'granted' ? true : choice === 'denied' ? false : required === null ? null : !required;

  useClientLayoutEffect(() => {
    if (ready && allowed !== null) configureAnalytics(allowed);
  }, [ready, allowed]);

  const choose = useCallback((next: ConsentChoice) => {
    saveConsent(next);
    setChoice(next);
    setAsking(false);
  }, []);

  const value = useMemo<ConsentValue>(
    () => ({
      required,
      choice,
      allowed: allowed === true && ready && !notCounted(),
      asking: ready && !notCounted() && (asking || (required === true && !choice)),
      choose,
      reopen: () => setAsking(true),
    }),
    [required, choice, allowed, ready, asking, choose],
  );

  return <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>;
}

export function useConsent(): ConsentValue {
  return useContext(ConsentContext);
}

export function usePrivacyChoices() {
  const { reopen } = useConsent();
  const [available, setAvailable] = useState(false);
  useEffect(() => setAvailable(!notCounted()), []);
  return { available, reopen };
}

export function PageViews() {
  const { allowed } = useConsent();
  const { pathname } = useLocation();
  useEffect(() => {
    if (allowed) track('page_view');
  }, [pathname, allowed]);
  return null;
}

export function useTrack(type: FunnelEvent, when: boolean, key?: string, productId?: string) {
  const { allowed } = useConsent();
  useEffect(() => {
    if (allowed && when) track(type, { productId });
  }, [allowed, when, key]);
}
