import { useEffect, useState } from 'react';

export const documentOrder = ['offer', 'terms', 'privacy', 'consent', 'refund', 'agreement'] as const;
export type DocumentSlug = (typeof documentOrder)[number];
type LegalSection = { title: string; paragraphs?: string[]; bullets?: string[] };
type LegalDocument = { title: string; shortTitle?: string; summary?: string; updated_at?: string; draft?: number; sections: LegalSection[] };
type Documents = Partial<Record<DocumentSlug, LegalDocument>>;

let pending: Promise<Documents> | undefined;
function readDocuments() {
  pending ??= fetch('/shm/v1/system/documents').then(async response => {
    if (!response.ok) throw new Error('Documents request failed');
    const body = await response.json();
    const payload = body?.data ?? body;
    const documents = Array.isArray(payload) ? payload[0] ?? {} : payload;
    if (!documents || typeof documents !== 'object' || Array.isArray(documents) || body?.error) {
      throw new Error('Invalid documents response');
    }
    return documents as Documents;
  }).finally(() => { pending = undefined; });
  return pending;
}

export function useLegalDocuments() {
  const [documents, setDocuments] = useState<Documents>({});
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    void readDocuments().then(value => {
      if (!active) return;
      setDocuments(value);
      setStatus('ready');
    }).catch(() => { if (active) setStatus('error'); });
    return () => { active = false; };
  }, [attempt]);

  const retry = () => {
    setStatus('loading');
    setAttempt(value => value + 1);
  };
  const entries = documentOrder.flatMap(slug => {
    const document = documents[slug];
    return document ? [{ slug, href: '/documents/' + slug, document }] : [];
  });
  return { documents, entries, status, retry };
}
