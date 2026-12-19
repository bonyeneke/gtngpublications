import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api } from './api';
export { Button } from './components/ui/button';

export type Run = (action: () => Promise<unknown>, success?: string) => Promise<void>;
export function useList<T>(path: string, version: number) {
  const [data, setData] = useState<T[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api<T[]>(path).then(rows => { if (current) setData(rows); })
      .catch(error => { if (current) setError(error.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [path, version]);
  return { data, error, loading };
}
export function Panel({ children, title }: { children: ReactNode; title?: string }) {
  return <section className="panel">{title && <h2>{title}</h2>}{children}</section>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function Status({ value }: { value: string }) {
  return <span className="status" data-status={value}>{value.replaceAll('_', ' ')}</span>;
}
export function Result({ loading, error }: { loading: boolean; error: string }) {
  return error ? <p role="alert" className="error">{error}</p> : loading ? <p className="muted">Loading…</p> : null;
}
export function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}
export const str = (data: FormData, key: string) => String(data.get(key) ?? '');
export const formatDate = (value?: string | null) => value ? new Date(value).toLocaleString() : '—';
