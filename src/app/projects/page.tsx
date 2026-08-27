'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Project } from '@/types';
import { projectsApi } from '@/lib/api/projects';
import { describeError } from '@/lib/api/client';
import { formatRelativeTime } from '@/lib/format';
import { useProjectList } from '@/hooks/useProjectList';
import ErrorState from '@/components/ui/ErrorState';
import AppHeader, { AppFooter } from '@/components/ui/AppHeader';
import { Button, IconButton, buttonClasses } from '@/components/ui/Button';
import StatusBadge, { getProjectStatusCategory } from '@/components/ui/StatusBadge';
import Dialog from '@/components/ui/Dialog';
import Toast from '@/components/ui/Toast';
import { Skeleton } from '@/components/ui/LoadingState';
import { inputClasses, labelClasses } from '@/components/ui/field';
import { cx } from '@/components/ui/cx';
import { Sparkles, Search, ArrowRight, Download, Trash2, Loader2, Copy, Pencil, Plus } from 'lucide-react';

type StatusCategory = 'all' | 'ready' | 'generating' | 'attention' | 'draft';
type SortField = 'updated' | 'created' | 'name';

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Ready' },
  { id: 'generating', label: 'Generating' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'draft', label: 'Draft' },
] as const;

export default function ProjectsPage() {
  const router = useRouter();
  const { projects, setProjects, status, error: loadError, reload, remove, exportZip, exportingId } = useProjectList();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusCategory>('all');
  const [sortBy, setSortBy] = useState<SortField>('updated');

  // Action states
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [editingProject, setEditingProject] = useState<{ id: string; name: string } | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [isSavingName, setIsSavingName] = useState(false);
  const [actionSuccessNotice, setActionSuccessNotice] = useState<string | null>(null);

  const triggerNotice = (msg: string) => {
    setActionSuccessNotice(msg);
    setTimeout(() => setActionSuccessNotice(null), 3000);
  };

  const handleExportZip = async (project: Project, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      await exportZip(project);
      triggerNotice(`Exported zip for "${project.name}"`);
    } catch (err) {
      alert(describeError(err, 'Failed to download project source code'));
    }
  };

  const handleDuplicateProject = async (id: string, name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      setDuplicatingId(id);
      const copy = await projectsApi.duplicate(id);
      setProjects((prev) => [copy, ...prev]);
      triggerNotice(`Duplicated "${name}" as "${copy.name}"`);
    } catch (err) {
      alert(describeError(err, 'Failed to duplicate project'));
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleStartRename = (project: Project, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    setEditingProject({ id: project.id, name: project.name });
    setEditNameValue(project.name);
  };

  const handleSaveRename = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editingProject || !editNameValue.trim() || isSavingName) return;
    const name = editNameValue.trim();
    try {
      setIsSavingName(true);
      const updated = await projectsApi.rename(editingProject.id, name);
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? { ...p, name: updated.name } : p)));
      triggerNotice(`Renamed to "${updated.name}"`);
      setEditingProject(null);
    } catch (err) {
      alert(describeError(err, 'Failed to rename project'));
    } finally {
      setIsSavingName(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await remove(id);
      setDeleteConfirmId(null);
      triggerNotice('Project deleted successfully');
    } catch (err) {
      alert(describeError(err, 'Failed to delete project'));
    }
  };

  const filteredAndSortedProjects = useMemo(() => {
    const filtered = projects.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.description.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;

      if (statusFilter === 'all') return true;
      const cat = getProjectStatusCategory(p.status);
      return cat === statusFilter;
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'created') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      // default: updated
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [projects, searchQuery, statusFilter, sortBy]);

  const deleteTarget = projects.find((p) => p.id === deleteConfirmId);
  const isFiltered = searchQuery !== '' || statusFilter !== 'all';

  return (
    <div className="min-h-screen flex flex-col">
      <Toast message={actionSuccessNotice} />

      <AppHeader
        cta={
          <Link href="/applications" className={buttonClasses({ size: 'sm' })}>
            <Plus className="size-4" aria-hidden="true" />
            New project
          </Link>
        }
      />

      <main className="flex-1 w-full">
        {/* Page hero */}
        <section className="relative overflow-hidden border-b border-line">
          <div className="bg-disco absolute inset-0 [mask-image:linear-gradient(to_bottom,black,transparent)]" aria-hidden="true" />
          <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-12 pb-10 sm:pt-16">
            <p className="text-label font-semibold uppercase tracking-[0.14em] text-primary-ink animate-fade-up">Workspace</p>
            <div className="mt-3 flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
              <div className="animate-fade-up [animation-delay:60ms]">
                <h1 className="font-display text-display-xl font-bold tracking-tight">
                  Your <span className="text-shine">projects</span>
                  <span className="ml-3 inline-flex h-8 min-w-8 translate-y-[-0.4em] items-center justify-center rounded-full bg-inverse px-2.5 align-middle font-sans text-body-sm font-semibold text-ink-inverse">
                    {projects.length}
                  </span>
                </h1>
                <p className="mt-3 max-w-xl text-body-lg text-ink-2">
                  Every app you have described, with its build state. Open one to keep iterating, or fork it as a starting point.
                </p>
              </div>
              <Link href="/applications" className={buttonClasses({ size: 'lg', className: 'self-start md:self-auto sm:hidden' })}>
                <Plus className="size-5" aria-hidden="true" />
                New project
              </Link>
            </div>

            {/* Search, status filters & sort */}
            <div className="mt-8 flex flex-col gap-3 lg:flex-row lg:items-center animate-fade-up [animation-delay:120ms]">
              <div className="relative lg:w-72">
                <label htmlFor="project-search" className="sr-only">Search projects</label>
                <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden="true" />
                <input
                  id="project-search"
                  type="search"
                  placeholder="Search by name or description"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={inputClasses('pl-10')}
                />
              </div>

              <div role="group" aria-label="Filter by status" className="-mx-4 px-4 overflow-x-auto scrollbar-none lg:mx-0 lg:px-0">
                <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface p-1 shadow-sm">
                  {STATUS_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={statusFilter === f.id}
                      onClick={() => setStatusFilter(f.id)}
                      className={cx(
                        'h-9 whitespace-nowrap rounded-md px-3.5 text-body-sm font-medium transition-[background-color,color] duration-200',
                        statusFilter === f.id ? 'bg-inverse text-ink-inverse' : 'text-ink-2 hover:bg-primary-muted hover:text-ink'
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 sm:w-72 lg:ml-auto lg:w-60">
                <label htmlFor="project-sort" className="text-body-sm text-ink-2 whitespace-nowrap">Sort by</label>
                <select
                  id="project-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortField)}
                  className={inputClasses('pr-8 font-medium')}
                >
                  <option value="updated">Last updated</option>
                  <option value="created">Date created</option>
                  <option value="name">Name (A–Z)</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        <section aria-label="Projects" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10">
          {status === 'signed-out' ? (
            <ErrorState
              title="Sign in to see your projects"
              message="Your projects are saved to your account."
              onRetry={() => router.push('/sign-in?redirect_url=' + encodeURIComponent('/projects'))}
              retryLabel="Sign in"
            />
          ) : status === 'error' ? (
            <ErrorState title="Projects could not load" message={loadError ?? 'Please try again.'} onRetry={reload} />
          ) : status === 'loading' ? (
            <div role="status" aria-label="Loading projects" className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="rounded-xl border border-line bg-surface p-6 space-y-4">
                  <Skeleton className="h-6 w-24 rounded-full" />
                  <Skeleton className="h-5 w-2/3" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ))}
            </div>
          ) : filteredAndSortedProjects.length === 0 ? (
            <div className="animate-fade-up mx-auto max-w-lg rounded-xl border border-dashed border-line-strong bg-surface px-6 py-14 text-center">
              <div className="mx-auto flex size-14 items-center justify-center rounded-xl bg-primary text-on-primary shadow-glow rotate-[-4deg]">
                <Sparkles className="size-7" aria-hidden="true" />
              </div>
              <h2 className="mt-6 font-display text-heading-lg font-semibold">
                {isFiltered ? 'Nothing matches' : 'No projects yet'}
              </h2>
              <p className="mx-auto mt-2 max-w-sm text-body-sm text-ink-2">
                {isFiltered
                  ? 'No projects match your search or status filter.'
                  : 'Describe the app you want in a few sentences and Shipshape plans, builds and checks it.'}
              </p>
              <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2">
                {isFiltered && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearchQuery('');
                      setStatusFilter('all');
                    }}
                  >
                    Clear filters
                  </Button>
                )}
                <Link href="/applications" className={buttonClasses()}>
                  <Sparkles className="size-4" aria-hidden="true" />
                  Start a project
                </Link>
              </div>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filteredAndSortedProjects.map((p, i) => {
                const brandChar = (p.name || 'P').trim().charAt(0).toUpperCase();
                const category = getProjectStatusCategory(p.status);

                return (
                  <li
                    key={p.id}
                    style={{ animationDelay: `${Math.min(i * 40, 360)}ms` }}
                    className={cx(
                      'group relative flex flex-col justify-between gap-5 overflow-hidden rounded-xl border border-line bg-surface p-6 shadow-sm animate-fade-up',
                      'transition-[transform,box-shadow,border-color] duration-300 ease-out hover:-translate-y-1 hover:border-line-strong hover:shadow-md focus-within:border-line-strong',
                      "before:absolute before:inset-x-0 before:top-0 before:h-[3px] before:bg-primary before:origin-left before:scale-x-0 before:transition-transform before:duration-300 hover:before:scale-x-100 focus-within:before:scale-x-100",
                      category === 'attention' && 'before:bg-error'
                    )}
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge status={p.status} />
                        <time dateTime={p.updatedAt} className="text-caption text-ink-3">
                          {formatRelativeTime(p.updatedAt)}
                        </time>
                      </div>

                      <div className="flex items-start gap-3.5">
                        <div
                          aria-hidden="true"
                          className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary-subtle font-display text-heading-md font-bold text-primary-ink transition-[background-color,color,transform] duration-300 group-hover:bg-primary group-hover:text-on-primary group-hover:rotate-[-4deg]"
                        >
                          {brandChar}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1">
                            <h3 className="truncate font-display text-heading-md font-semibold">{p.name}</h3>
                            <IconButton
                              label={`Rename ${p.name}`}
                              onClick={(e) => handleStartRename(p, e)}
                              className="size-7! opacity-100 sm:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Pencil className="size-3.5" />
                            </IconButton>
                          </div>
                          <p className="mt-1 line-clamp-2 text-body-sm text-ink-2">{p.description}</p>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-line-subtle pt-4">
                      <div className="flex items-center gap-0.5 -ml-2">
                        <IconButton
                          label={`Duplicate ${p.name}`}
                          onClick={(e) => handleDuplicateProject(p.id, p.name, e)}
                          disabled={duplicatingId === p.id}
                        >
                          {duplicatingId === p.id ? <Loader2 className="size-4 animate-spin text-primary" /> : <Copy className="size-4" />}
                        </IconButton>
                        <IconButton
                          label={`Download ${p.name} source (.zip)`}
                          onClick={(e) => handleExportZip(p, e)}
                          disabled={exportingId === p.id}
                        >
                          {exportingId === p.id ? <Loader2 className="size-4 animate-spin text-primary" /> : <Download className="size-4" />}
                        </IconButton>
                        <IconButton label={`Delete ${p.name}`} tone="danger" onClick={() => setDeleteConfirmId(p.id)}>
                          <Trash2 className="size-4" />
                        </IconButton>
                      </div>

                      <Link
                        href={`/workspace/${p.id}`}
                        className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'group/open' })}
                      >
                        Open
                        <span className="sr-only"> {p.name}</span>
                        <ArrowRight className="size-4 transition-transform duration-200 group-hover/open:translate-x-0.5" aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>

      {/* Delete confirmation */}
      <Dialog
        open={!!deleteConfirmId}
        onClose={() => setDeleteConfirmId(null)}
        role="alertdialog"
        tone="danger"
        title={`Delete “${deleteTarget?.name ?? 'project'}”?`}
        description="This permanently deletes the project and all of its generated files."
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteConfirmId(null)} data-autofocus>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => deleteConfirmId && handleDeleteProject(deleteConfirmId)}>
              <Trash2 className="size-4" aria-hidden="true" />
              Delete project
            </Button>
          </>
        }
      />

      {/* Rename */}
      <Dialog open={!!editingProject} onClose={() => setEditingProject(null)} title="Rename project">
        <form id="rename-form" onSubmit={handleSaveRename} className="space-y-5">
          <div>
            <label htmlFor="rename-input" className={labelClasses}>Project name</label>
            <input
              id="rename-input"
              type="text"
              value={editNameValue}
              onChange={(e) => setEditNameValue(e.target.value)}
              data-autofocus
              className={inputClasses()}
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditingProject(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSavingName || !editNameValue.trim()}>
              {isSavingName && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Save name
            </Button>
          </div>
        </form>
      </Dialog>

      <AppFooter />
    </div>
  );
}
