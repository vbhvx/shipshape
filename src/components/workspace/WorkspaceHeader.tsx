import React from 'react';
import Link from 'next/link';
import { UserButton } from '@clerk/nextjs';
import { Download, RotateCcw, ExternalLink, Layers, Sparkles, Server, ArrowLeft, Loader2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import StatusBadge from '@/components/ui/StatusBadge';
import { userButtonAppearance } from '@/components/ui/AppHeader';
import { cx } from '@/components/ui/cx';
import { Project, ProjectVersion } from '@/types';

interface WorkspaceHeaderProps {
  project: Project;
  versions: ProjectVersion[];
  activeVersionId?: string;
  onSelectVersion: (versionId: string) => void;
  onExport: () => void;
  onRestartSandbox: () => void;
  isExporting: boolean;
  isRestarting: boolean;
}

export default function WorkspaceHeader({
  project,
  versions,
  activeVersionId,
  onSelectVersion,
  onExport,
  onRestartSandbox,
  isExporting,
  isRestarting,
}: WorkspaceHeaderProps) {
  const currentVersion = versions.find((v) => v.id === activeVersionId) || versions[0];

  const iconLink =
    'inline-flex size-9 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-primary-muted hover:text-ink focus-visible:outline-none focus-visible:shadow-focus';

  return (
    <header className="h-14 shrink-0 border-b border-line bg-surface px-2 sm:px-4 flex items-center justify-between gap-3 z-40">
      {/* Left: back, brand, project */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <Link href="/projects" className={cx(iconLink, 'sm:w-auto sm:px-2.5 sm:gap-1.5 text-body-sm font-medium')}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">Projects</span>
          <span className="sm:hidden sr-only">Back to projects</span>
        </Link>

        <span className="h-5 w-px bg-line" aria-hidden="true" />

        <div className="flex min-w-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element -- a 24px static SVG */}
          <img src="/icon.svg" alt="" width={24} height={24} className="hidden sm:block size-6 rounded-md" />
          <h1 className="truncate font-display text-body-md font-bold tracking-tight max-w-[40vw] sm:max-w-[220px]">
            {project.name}
          </h1>
          <span className="hidden sm:contents">
            <StatusBadge status={project.status} />
          </span>
        </div>
      </div>

      {/* Center: version selector */}
      <div className="hidden md:flex items-center">
        <label className="group flex h-9 items-center gap-2 rounded-md border border-line-strong bg-surface pl-2.5 pr-1 text-body-sm transition-[border-color,box-shadow] focus-within:border-primary focus-within:shadow-focus hover:border-ink-3">
          <Layers className="size-4 text-ink-3" aria-hidden="true" />
          <span className="text-ink-2">Version</span>
          <select
            value={currentVersion?.id || ''}
            onChange={(e) => onSelectVersion(e.target.value)}
            disabled={versions.length === 0}
            className="h-full max-w-[220px] bg-transparent font-semibold text-ink focus:outline-none"
          >
            {versions.length === 0 && <option value="">None yet</option>}
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.versionNumber} — {v.changeSummary.slice(0, 30)}
                {v.id === activeVersionId ? ' (active)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Right: environment, actions, account */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <ul className="hidden xl:flex items-center gap-1.5 text-caption text-ink-2" aria-label="Environment">
          <li className="inline-flex h-7 items-center gap-1.5 rounded-full bg-line-subtle px-2.5">
            <Sparkles className="size-3.5 text-primary-ink" aria-hidden="true" />
            Built-in engine
          </li>
          <li className="inline-flex h-7 items-center gap-1.5 rounded-full bg-line-subtle px-2.5">
            <Server className="size-3.5 text-primary-ink" aria-hidden="true" />
            Local isolated sandbox
          </li>
        </ul>

        <span className="hidden xl:block h-5 w-px bg-line" aria-hidden="true" />

        <IconButton label="Restart sandbox runtime" onClick={onRestartSandbox} disabled={isRestarting}>
          <RotateCcw className={cx('size-4', isRestarting && 'animate-spin text-primary')} />
        </IconButton>

        <a
          href={`/api/v1/preview/${project.id}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Open preview in a new tab"
          title="Open preview in a new tab"
          className={iconLink}
        >
          <ExternalLink className="size-4" />
        </a>

        <Button size="sm" onClick={onExport} disabled={isExporting} aria-label="Export .zip" className="px-2.5! sm:px-3.5!">
          {isExporting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
          <span className="hidden sm:inline">{isExporting ? 'Exporting…' : 'Export .zip'}</span>
        </Button>

        <span className="h-5 w-px bg-line" aria-hidden="true" />

        <UserButton userProfileMode="navigation" userProfileUrl="/settings" appearance={userButtonAppearance} />
      </div>
    </header>
  );
}
