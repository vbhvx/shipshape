'use client';

import React from 'react';
import { BuildLog, BuildCheckResult } from '@/types';
import { Terminal, Wrench, CheckCircle2, XCircle, MinusCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';

interface DiagnosticsPanelProps {
  logs: BuildLog[];
  buildResults: BuildCheckResult[];
  onTriggerRepair?: () => void;
  isRepairing?: boolean;
}

export default function DiagnosticsPanel({
  logs,
  buildResults,
  onTriggerRepair,
  isRepairing,
}: DiagnosticsPanelProps) {
  const hasErrors = buildResults.some((b) => b.status === 'failed') || logs.some((l) => l.streamType === 'stderr');

  const checkIcon = (status: BuildCheckResult['status']) =>
    status === 'passed' ? (
      <CheckCircle2 className="size-4 text-success" aria-hidden="true" />
    ) : status === 'failed' ? (
      <XCircle className="size-4 text-error" aria-hidden="true" />
    ) : (
      <MinusCircle className="size-4 text-ink-3" aria-hidden="true" />
    );

  return (
    <div className="h-full flex flex-col bg-canvas">
      <div className="p-4 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Terminal className="size-4 text-ink-2" aria-hidden="true" />
          <h2 className="font-display text-body-md font-semibold">Diagnostics</h2>
          <span
            className={cx(
              'inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full text-label font-semibold',
              hasErrors ? 'bg-error-subtle text-error-ink' : 'bg-success-subtle text-success-ink'
            )}
          >
            <span className={cx('size-1.5 rounded-full', hasErrors ? 'bg-error' : 'bg-success')} aria-hidden="true" />
            {hasErrors ? 'Needs attention' : 'Healthy'}
          </span>
        </div>

        {hasErrors && onTriggerRepair && (
          <Button size="sm" onClick={onTriggerRepair} disabled={isRepairing}>
            {isRepairing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Wrench className="size-4" aria-hidden="true" />}
            {isRepairing ? 'Repairing…' : 'Repair with the agent'}
          </Button>
        )}
      </div>

      {buildResults.length > 0 && (
        <ul className="p-4 border-b border-line grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {buildResults.map((b) => (
            <li
              key={b.id}
              className={cx(
                'rounded-lg border bg-surface p-3.5 shadow-sm border-t-[3px]',
                b.status === 'failed' ? 'border-line border-t-error' : b.status === 'passed' ? 'border-line border-t-success' : 'border-line border-t-line-strong'
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-caption font-semibold uppercase tracking-wider">{b.checkType.replace('_', ' ')}</span>
                <span className="inline-flex items-center gap-1 text-caption font-semibold capitalize">
                  {checkIcon(b.status)}
                  {b.status}
                </span>
              </div>
              <p className="mt-1 text-caption text-ink-3">
                {b.durationMs}ms · exit {b.exitCode}
              </p>
              {b.errors && b.errors.length > 0 && (
                <p className="mt-2 rounded-md bg-error-subtle p-2 font-mono text-caption text-error-ink break-words">{b.errors[0].message}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="scheme-dark flex-1 overflow-y-auto p-4 font-mono text-[12px] leading-relaxed space-y-0.5 bg-inverse text-ink-inverse-2" role="log" aria-label="Build log">
        {logs.length === 0 ? (
          <p className="py-8 text-center font-sans text-body-sm text-ink-inverse-2">
            No validation logs yet. Build output appears here when a build runner is configured.
          </p>
        ) : (
          logs.map((l) => (
            <div
              key={l.id}
              className={cx(
                l.streamType === 'stderr' ? 'text-[#ff8a8f]' : l.streamType === 'system' ? 'text-primary font-medium' : 'text-ink-inverse'
              )}
            >
              <span className="select-none mr-3 text-ink-inverse-2/60">{new Date(l.timestamp).toLocaleTimeString()}</span>
              <span>{l.content}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
