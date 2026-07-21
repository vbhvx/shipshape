'use client';

import React, { useState, useEffect } from 'react';
import { ProjectVersion, VersionDiff } from '@/types';
import { projectsApi } from '@/lib/api/projects';
import { describeError } from '@/lib/api/client';
import { RotateCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';

interface VersionDiffPanelProps {
  projectId: string;
  versions: ProjectVersion[];
  activeVersionId?: string;
  onRestoreVersion: (versionId: string) => void;
  isRestoring?: boolean;
}

export default function VersionDiffPanel({
  projectId,
  versions,
  activeVersionId,
  onRestoreVersion,
  isRestoring,
}: VersionDiffPanelProps) {
  const [selectedVersionId, setSelectedVersionId] = useState<string>(
    activeVersionId || versions[versions.length - 1]?.id || ''
  );
  const [diff, setDiff] = useState<VersionDiff | null>(null);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);

  // Loads the diff when the version changes. Choosing a file only changes what is shown,
  // so it is not a dependency (it used to refetch the whole diff on every click).
  useEffect(() => {
    if (!selectedVersionId) return;
    let ignore = false;
    setLoadingDiff(true);
    setDiffError(null);
    projectsApi
      .diff(projectId, selectedVersionId)
      .then((next) => {
        if (ignore) return;
        setDiff(next);
        setSelectedFilePath(next.files[0]?.path ?? null);
      })
      .catch((err) => {
        if (!ignore) setDiffError(describeError(err, 'Could not load this version\'s changes.'));
      })
      .finally(() => {
        if (!ignore) setLoadingDiff(false);
      });
    return () => {
      ignore = true;
    };
  }, [projectId, selectedVersionId]);

  const selectedFileDiff = diff?.files.find((f) => f.path === selectedFilePath);

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Versions */}
      <div className="p-3 border-b border-line bg-surface space-y-3">
        <div className="flex items-center justify-between gap-2 min-h-9">
          <h2 className="font-display text-body-md font-semibold">Versions</h2>
          {selectedVersionId && selectedVersionId !== activeVersionId && (
            <Button size="sm" onClick={() => onRestoreVersion(selectedVersionId)} disabled={isRestoring}>
              <RotateCcw className="size-4" aria-hidden="true" />
              {isRestoring ? 'Restoring…' : 'Restore this version'}
            </Button>
          )}
        </div>

        <div role="group" aria-label="Choose a version" className="flex gap-2 overflow-x-auto scrollbar-none pb-1 -mx-3 px-3">
          {versions.length === 0 && <p className="text-body-sm text-ink-3">No versions yet.</p>}
          {versions.map((v) => {
            const isSelected = v.id === selectedVersionId;
            const isActive = v.id === activeVersionId;
            return (
              <button
                key={v.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedVersionId(v.id)}
                className={cx(
                  'w-44 shrink-0 rounded-lg border px-3 py-2.5 text-left transition-[border-color,background-color,box-shadow,transform] duration-200 focus-visible:outline-none focus-visible:shadow-focus',
                  isSelected
                    ? 'border-primary bg-primary-muted shadow-glow'
                    : 'border-line bg-surface hover:border-line-strong hover:-translate-y-0.5'
                )}
              >
                <span className="flex items-center gap-1.5">
                  <span className="font-display text-body-sm font-bold">v{v.versionNumber}</span>
                  {isActive && (
                    <span className="inline-flex h-5 items-center rounded-full bg-inverse px-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-inverse">
                      Active
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-caption text-ink-2">{v.changeSummary}</span>
                <span className="mt-1 block text-caption text-ink-3">
                  {new Date(v.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Diff explorer */}
      <div className="flex-1 flex flex-col sm:flex-row overflow-hidden">
        <div className="sm:w-48 max-h-40 sm:max-h-none shrink-0 border-b sm:border-b-0 sm:border-r border-line overflow-y-auto bg-surface p-2 space-y-0.5">
          <p className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.12em] text-ink-3">
            Changed files ({diff?.summary.filesChanged || 0})
          </p>

          {loadingDiff ? (
            <p className="flex items-center gap-2 p-2 text-body-sm text-ink-2">
              <Loader2 className="size-4 animate-spin text-primary" aria-hidden="true" /> Computing diff…
            </p>
          ) : diffError ? (
            <p role="alert" className="p-2 text-body-sm text-error-ink">{diffError}</p>
          ) : !diff || diff.files.length === 0 ? (
            <p className="p-2 text-body-sm text-ink-3">No file differences.</p>
          ) : (
            diff.files.map((f) => {
              const isSelected = f.path === selectedFilePath;
              return (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelectedFilePath(f.path)}
                  aria-current={isSelected ? 'true' : undefined}
                  title={f.path}
                  className={cx(
                    'w-full h-8 text-left px-2 rounded-md flex items-center justify-between gap-2 text-caption transition-colors focus-visible:outline-none focus-visible:shadow-focus',
                    isSelected ? 'bg-inverse text-ink-inverse font-medium' : 'text-ink-2 hover:bg-primary-muted hover:text-ink'
                  )}
                >
                  <span className="truncate font-mono">{f.path.split('/').pop()}</span>
                  <span className="flex shrink-0 items-center gap-1 font-mono text-[11px]">
                    {f.additions > 0 && <span className={isSelected ? 'text-[#6ee7b7]' : 'text-success-ink'}>+{f.additions}</span>}
                    {f.deletions > 0 && <span className={isSelected ? 'text-[#ff8a8f]' : 'text-error-ink'}>-{f.deletions}</span>}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="scheme-dark flex-1 min-w-0 overflow-auto bg-inverse text-ink-inverse font-mono text-[12px] p-4">
          {selectedFileDiff ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-inverse-line">
                <span className="truncate font-semibold">{selectedFileDiff.path}</span>
                <span className="shrink-0 rounded-full bg-inverse-2 px-2 py-0.5 text-[10px] uppercase tracking-wider text-ink-inverse-2">
                  {selectedFileDiff.status}
                </span>
              </div>

              {selectedFileDiff.status === 'unchanged' ? (
                <p className="py-4 text-ink-inverse-2">This file is identical to the base version.</p>
              ) : selectedFileDiff.hunks && selectedFileDiff.hunks.length > 0 ? (
                <div className="overflow-hidden rounded-md border border-inverse-line divide-y divide-inverse-line">
                  {selectedFileDiff.hunks.map((hunk, hIdx) => (
                    <div key={hIdx}>
                      <div className="px-3 py-1 bg-inverse-2 text-[11px] text-primary select-none">
                        @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
                      </div>
                      {hunk.lines.map((line, lIdx) => {
                        const isAdd = line.startsWith('+');
                        const isDel = line.startsWith('-');
                        return (
                          <div
                            key={lIdx}
                            className={cx(
                              'px-3 py-0.5 whitespace-pre flex gap-2 border-l-2',
                              isAdd
                                ? 'bg-success/15 border-success text-[#c6f6dd]'
                                : isDel
                                  ? 'bg-error/15 border-error text-[#ffc2c6] line-through decoration-error/60'
                                  : 'border-transparent text-ink-inverse-2'
                            )}
                          >
                            <span className="w-3 select-none opacity-60" aria-hidden="true">{isAdd ? '+' : isDel ? '-' : ' '}</span>
                            <span className="sr-only">{isAdd ? 'added: ' : isDel ? 'removed: ' : ''}</span>
                            <span className="flex-1">{line.slice(1)}</span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap text-ink-inverse">{selectedFileDiff.newContent}</pre>
              )}
            </div>
          ) : (
            <p className="py-8 text-center font-sans text-body-sm text-ink-inverse-2">Select a file to see its changes.</p>
          )}
        </div>
      </div>
    </div>
  );
}
