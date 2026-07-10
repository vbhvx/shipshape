'use client';

import React, { useState } from 'react';
import {
  Monitor,
  Tablet,
  Smartphone,
  RotateCw,
  ExternalLink,
  Shield,
} from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';

interface LivePreviewPanelProps {
  projectId: string;
  previewUrl?: string;
  isRunning: boolean;
  activeVersionId?: string | null;
  refreshTrigger?: number;
}

export default function LivePreviewPanel({
  projectId,
  previewUrl,
  isRunning,
  activeVersionId,
  refreshTrigger,
}: LivePreviewPanelProps) {
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [refreshKey, setRefreshKey] = useState(0);

  const versionQuery = activeVersionId
    ? `?versionId=${activeVersionId}&t=${refreshKey + (refreshTrigger || 0)}`
    : `?t=${refreshKey + (refreshTrigger || 0)}`;
  const targetUrl = previewUrl || `/api/v1/preview/${projectId}${versionQuery}`;
  const sanitizedSubdomain = projectId.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 16).replace(/^-+|-+$/g, '');

  const handleRefresh = () => {
    setRefreshKey((k) => k + 1);
  };

  const getFrameWidth = () => {
    switch (viewport) {
      case 'mobile':
        return 'w-[375px] max-w-full';
      case 'tablet':
        return 'w-[768px] max-w-full';
      default:
        return 'w-full';
    }
  };

  const viewports = [
    { id: 'desktop', label: 'Desktop, full width', icon: Monitor },
    { id: 'tablet', label: 'Tablet, 768px', icon: Tablet },
    { id: 'mobile', label: 'Mobile, 375px', icon: Smartphone },
  ] as const;

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Preview toolbar */}
      <div className="h-12 px-2 sm:px-3 border-b border-line bg-surface flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <IconButton label="Refresh preview" onClick={handleRefresh}>
            <RotateCw className="size-4" />
          </IconButton>
          <div className="flex min-w-0 items-center gap-2 h-8 px-3 rounded-full bg-canvas border border-line text-caption font-mono text-ink-2">
            <span
              className={cx('size-2 rounded-full shrink-0', isRunning ? 'bg-success animate-pulse' : 'bg-ink-3')}
              role="img"
              aria-label={isRunning ? 'Sandbox running' : 'Sandbox stopped'}
            />
            <span className="truncate">
              <span className="hidden lg:inline text-ink-3">https://</span>sandbox-{sanitizedSubdomain}.shipshape.run
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div role="group" aria-label="Preview width" className="hidden sm:flex items-center gap-0.5 rounded-md border border-line bg-canvas p-0.5">
            {viewports.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewport(id)}
                aria-pressed={viewport === id}
                aria-label={label}
                title={label}
                className={cx(
                  'inline-flex size-8 items-center justify-center rounded-sm transition-colors focus-visible:outline-none focus-visible:shadow-focus',
                  viewport === id ? 'bg-inverse text-ink-inverse' : 'text-ink-2 hover:text-ink hover:bg-primary-muted'
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
              </button>
            ))}
          </div>

          <span className="hidden xl:inline-flex items-center gap-1 text-caption text-ink-2">
            <Shield className="size-3.5 text-success-ink" aria-hidden="true" />
            Isolated origin
          </span>
          <a
            href={targetUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open preview in a new window"
            title="Open preview in a new window"
            className="inline-flex size-9 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-primary-muted hover:text-ink focus-visible:outline-none focus-visible:shadow-focus"
          >
            <ExternalLink className="size-4" />
          </a>
        </div>
      </div>

      {/* Frame */}
      <div className="flex-1 bg-disco p-2 sm:p-4 flex items-stretch justify-center overflow-auto">
        <div
          className={cx(
            'h-full flex flex-col overflow-hidden rounded-lg border border-line-strong bg-surface shadow-lg transition-[width] duration-300 ease-out',
            getFrameWidth()
          )}
        >
          <div className="h-7 shrink-0 flex items-center gap-1.5 px-3 border-b border-line bg-canvas" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-error/70" />
            <span className="size-2.5 rounded-full bg-warning/80" />
            <span className="size-2.5 rounded-full bg-success/70" />
          </div>
          <iframe
            key={`${refreshKey}_${refreshTrigger || 0}_${activeVersionId || ''}`}
            src={targetUrl}
            title="Shipshape isolated application preview"
            sandbox="allow-scripts allow-forms allow-same-origin allow-modals"
            className="w-full flex-1 border-0 bg-white"
          />
        </div>
      </div>
    </div>
  );
}
