'use client';

import React, { useState } from 'react';
import { GeneratedFile } from '@/types';
import {
  FileCode,
  Search,
  Copy,
  Check,
  FileText,
  FileJson,
} from 'lucide-react';
import { cx } from '@/components/ui/cx';

interface CodeInspectorPanelProps {
  files: GeneratedFile[];
  selectedFile?: GeneratedFile | null;
  onSelectFile: (file: GeneratedFile) => void;
}

export default function CodeInspectorPanel({
  files,
  selectedFile,
  onSelectFile,
}: CodeInspectorPanelProps) {
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);

  const filteredFiles = files.filter((f) =>
    f.path.toLowerCase().includes(search.toLowerCase())
  );

  const activeFile = selectedFile || files.find((f) => f.path === 'src/app/page.tsx') || files[0];

  const handleCopy = () => {
    if (!activeFile || typeof window === 'undefined') return;
    navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getFileIcon = (path: string) => {
    if (path.endsWith('.json')) return <FileJson className="size-4 shrink-0 text-metallic" aria-hidden="true" />;
    if (path.endsWith('.css')) return <FileCode className="size-4 shrink-0 text-info" aria-hidden="true" />;
    if (path.endsWith('.md')) return <FileText className="size-4 shrink-0 opacity-60" aria-hidden="true" />;
    return <FileCode className="size-4 shrink-0 text-primary" aria-hidden="true" />;
  };

  const lines = activeFile ? activeFile.content.split('\n') : [];

  return (
    <div className="h-full flex flex-col sm:flex-row bg-canvas">
      {/* File tree */}
      <nav aria-label="Files" className="sm:w-60 lg:w-64 max-h-48 sm:max-h-none shrink-0 border-b sm:border-b-0 sm:border-r border-line flex flex-col bg-surface">
        <div className="p-3 border-b border-line">
          <label htmlFor="file-search" className="sr-only">Search files</label>
          <div className="relative">
            <Search className="pointer-events-none size-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true" />
            <input
              id="file-search"
              type="search"
              placeholder="Search files"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-9 pl-8 pr-3 rounded-md border border-line-strong bg-surface text-body-sm text-ink placeholder:text-ink-3 focus:outline-none focus:border-primary focus:shadow-focus transition-[border-color,box-shadow]"
            />
          </div>
        </div>

        <ul className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {filteredFiles.length === 0 && <li className="px-2.5 py-2 text-body-sm text-ink-3">No files match.</li>}
          {filteredFiles.map((f) => {
            const isSelected = activeFile?.path === f.path;
            return (
              <li key={f.path}>
                <button
                  type="button"
                  onClick={() => onSelectFile(f)}
                  aria-current={isSelected ? 'true' : undefined}
                  className={cx(
                    'w-full h-8 text-left px-2.5 rounded-md flex items-center justify-between gap-2 text-body-sm transition-colors focus-visible:outline-none focus-visible:shadow-focus',
                    isSelected ? 'bg-inverse text-ink-inverse font-medium' : 'text-ink-2 hover:bg-primary-muted hover:text-ink'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {getFileIcon(f.path)}
                    <span className="truncate font-mono text-caption">{f.path}</span>
                  </span>
                  {f.isModified && <span className="size-1.5 rounded-full bg-warning shrink-0" role="img" aria-label="Modified" title="Modified" />}
                  {f.isNew && <span className="size-1.5 rounded-full bg-success shrink-0" role="img" aria-label="New" title="New" />}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Code viewer */}
      <div className="scheme-dark flex-1 min-w-0 flex flex-col overflow-hidden bg-inverse text-ink-inverse">
        {activeFile ? (
          <>
            <div className="h-11 shrink-0 px-4 border-b border-inverse-line flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2 font-mono text-caption">
                {getFileIcon(activeFile.path)}
                <span className="truncate">{activeFile.path}</span>
                <span className="hidden md:inline shrink-0 text-ink-inverse-2">
                  {lines.length} lines · {activeFile.sizeBytes || Buffer.byteLength(activeFile.content, 'utf-8')} B
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1.5 h-8 px-3 rounded-md bg-inverse-2 text-caption font-medium text-ink-inverse transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:shadow-focus"
              >
                {copied ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
                <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            <div className="flex-1 overflow-auto py-3 font-mono text-[12px] leading-relaxed flex">
              <div className="select-none text-right pl-4 pr-4 text-ink-inverse-2/60 border-r border-inverse-line shrink-0" aria-hidden="true">
                {lines.map((_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>
              <pre className="flex-1 whitespace-pre">
                <code>
                  {lines.map((line, i) => (
                    <div key={i} className="pl-4 pr-4 hover:bg-white/5">
                      {line || ' '}
                    </div>
                  ))}
                </code>
              </pre>
            </div>
          </>
        ) : (
          <div className="h-full flex items-center justify-center text-body-sm text-ink-inverse-2">
            Select a file to read its source.
          </div>
        )}
      </div>
    </div>
  );
}
