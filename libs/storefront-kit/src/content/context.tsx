import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { injectedContent } from '../config.js';
import type { ContentSchema, ContentValues, FieldPath } from './define.js';
import { fieldAt, resolveContent } from './resolve.js';

export interface Register {}

export type RegisteredContent = Register extends { content: infer S extends ContentSchema } ? S : ContentSchema;

export const CONTENT_EVENT = 'endofszn:content';

const ContentContext = createContext<ContentValues<ContentSchema>>({});

export function ContentProvider({ schema, stored, children }: { schema: ContentSchema; stored: unknown; children: ReactNode }) {
  const [live, setLive] = useState<unknown>(() => injectedContent() ?? stored);

  useEffect(() => {
    setLive(injectedContent() ?? stored);
  }, [stored]);

  useEffect(() => {
    const onContent = (event: Event) => setLive((event as CustomEvent).detail);
    window.addEventListener(CONTENT_EVENT, onContent);
    return () => window.removeEventListener(CONTENT_EVENT, onContent);
  }, []);

  const values = useMemo(() => resolveContent(schema, live).values, [schema, live]);
  return <ContentContext.Provider value={values}>{children}</ContentContext.Provider>;
}

export function useContent(): ContentValues<RegisteredContent> {
  return useContext(ContentContext) as ContentValues<RegisteredContent>;
}

export function useContentField(path: FieldPath<RegisteredContent> | (string & {})): unknown {
  return fieldAt(useContext(ContentContext), path);
}
