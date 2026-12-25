'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { apiRequest, describeError } from '@/lib/api/client';

/** Shared look for the account-flow pages: the app's zinc monochrome system. */
export const inputClass =
  'w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-500 focus:outline-none';
export const btnPrimary =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-semibold disabled:opacity-50';
export const btnGhost =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-900 text-zinc-200 text-xs font-medium disabled:opacity-50';
export const btnDanger =
  'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-red-900 bg-red-950/40 hover:bg-red-950 text-red-200 text-xs font-semibold disabled:opacity-50';

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-5 space-y-4">
      {(title || action) && (
        <div className="flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-bold text-zinc-100">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-zinc-300">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'success'; children: ReactNode }) {
  const tones = {
    info: 'border-zinc-700 bg-zinc-900 text-zinc-300',
    error: 'border-red-900 bg-red-950/40 text-red-200',
    success: 'border-emerald-900 bg-emerald-950/40 text-emerald-200',
  };
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-3 py-2 text-xs ${tones[tone]}`}>
      {children}
    </div>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 pb-2">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-zinc-100">{title}</h1>
        {subtitle && <p className="text-xs text-zinc-400 mt-1 max-w-xl">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const pct = limit === null ? 0 : Math.min(100, Math.round((used / limit) * 100));
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-zinc-300">{label}</span>
        <span className="font-mono text-zinc-400">
          {used} / {limit === null ? 'unlimited' : limit}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden" role="progressbar" aria-valuenow={used} aria-valuemin={0} aria-valuemax={limit ?? undefined} aria-label={label}>
        <div className={`h-full ${pct >= 90 ? 'bg-red-400' : 'bg-zinc-200'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Runs one async action at a time, tracking busy/error/message state for a form or button. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await fn();
      if (success) setMessage(success);
      return result;
    } catch (err) {
      setError(describeError(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, message, run, setError, setMessage };
}

export const postAccount = <T,>(path: string, json: unknown, method = 'POST') =>
  apiRequest<T>(`/api/v1/account${path}`, { method, json });
