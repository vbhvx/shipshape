'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { projectsApi } from '@/lib/api/projects';
import { ApiClientError, describeError } from '@/lib/api/client';
import { useProjectList } from '@/hooks/useProjectList';
import ErrorState from '@/components/ui/ErrorState';
import { deriveProjectName } from '@/lib/project-utils';
import AppHeader, { AppFooter } from '@/components/ui/AppHeader';
import { Button, IconButton } from '@/components/ui/Button';
import StatusBadge from '@/components/ui/StatusBadge';
import Dialog from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/LoadingState';
import { inputClasses, labelClasses } from '@/components/ui/field';
import { cx } from '@/components/ui/cx';
import {
  Sparkles,
  Send,
  ArrowRight,
  Layout,
  BarChart3,
  ShoppingBag,
  Users,
  Loader2,
  Download,
  Trash2,
  Zap,
  Bot,
  Code2,
  LogIn,
  AlertCircle,
  X,
} from 'lucide-react';

export default function ApplicationsChatPage() {
  const router = useRouter();
  const { isSignedIn, isLoaded } = useAuth();
  const [prompt, setPrompt] = useState('');
  const [projectName, setProjectName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const { projects, status: projectsStatus, error: projectsError, reload: reloadProjects, remove, exportZip, exportingId } = useProjectList();
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  // Conversational message history
  const [chatMessages, setChatMessages] = useState<
    { role: 'assistant' | 'user'; text: string; timestamp: string; step?: string }[]
  >([
    {
      role: 'assistant',
      text: 'Hello! I am your Shipshape AI Engineering Assistant. What are we building today? Describe your application idea below or pick an architectural blueprint to start.',
      timestamp: 'Just now',
    },
  ]);

  const executeGeneration = async (promptText: string, customName?: string) => {
    if (!promptText.trim() || isSubmitting) return;

    setIsSubmitting(true);
    setError('');

    const finalName = deriveProjectName(promptText, customName || projectName);

    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    setChatMessages((prev) => [
      ...prev,
      {
        role: 'user',
        text: promptText.trim(),
        timestamp,
      },
      {
        role: 'assistant',
        text: `Starting synthesis for "${finalName}"... Interpreting requirements, designing schema & Next.js App Router structure, and setting up isolated sandbox live preview.`,
        timestamp: 'Just now',
        step: 'Initializing agentic pipeline...',
      },
    ]);

    try {
      const created = await projectsApi.create({ name: finalName, description: promptText.trim() });
      const projectId = created.id;
      sessionStorage.removeItem('shipshape_pending_prompt');

      // Navigate immediately into the workspace with autostart
      router.push(`/workspace/${projectId}?autostart=true`);
    } catch (err) {
      if (err instanceof ApiClientError && err.isUnauthenticated) {
        // Keep the prompt across the sign-in round trip, then start automatically.
        sessionStorage.setItem('shipshape_pending_prompt', promptText.trim());
        router.push('/sign-in?redirect_url=' + encodeURIComponent('/applications?autostart=true'));
        return;
      }
      setError(describeError(err, 'An error occurred while creating the project.'));
      setIsSubmitting(false);
    }
  };

  // Restore prompt if user just returned from sign-in
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const pending = sessionStorage.getItem('shipshape_pending_prompt');
    if (pending) {
      setPrompt(pending);
      const urlParams = new URLSearchParams(window.location.search);
      if (urlParams.get('autostart') === 'true' && isSignedIn) {
        sessionStorage.removeItem('shipshape_pending_prompt');
        window.history.replaceState({}, '', '/applications');
        executeGeneration(pending);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn]);

  const quickStarters = [
    {
      title: 'Kanban Sprint Board',
      icon: <Layout className="size-5" aria-hidden="true" />,
      name: 'SprintFlow Kanban',
      prompt:
        'Build a high-performance Kanban and sprint task management application with drag-and-drop workflow columns, priority tagging, status metrics, dark mode, real-time client persistence, and CSV export.',
    },
    {
      title: 'AI Analytics & Latency Telemetry',
      icon: <BarChart3 className="size-5" aria-hidden="true" />,
      name: 'PulseMetrics Observability',
      prompt:
        'Create an AI inference and KPI analytics dashboard with dynamic progress breakdown bars, model accuracy charts, latency monitoring, and CSV reporting.',
    },
    {
      title: 'Luxury Boutique E-Commerce Store',
      icon: <ShoppingBag className="size-5" aria-hidden="true" />,
      name: 'Velour Fragrance Store',
      prompt:
        'Design a modern luxury boutique catalog with interactive product filtering, shopping cart drawer with live subtotal calculation, inventory stock tracking, and checkout simulation.',
    },
    {
      title: 'Venture Capital Deal CRM',
      icon: <Users className="size-5" aria-hidden="true" />,
      name: 'Veloce Deal Pipeline',
      prompt:
        'Build an early-stage venture capital deal pipeline CRM tracking startup funding rounds, syndicate partners, founder evaluation notes, valuation metrics, and portfolio ROI.',
    },
  ];

  const handleSelectStarter = (starter: (typeof quickStarters)[0]) => {
    setProjectName(starter.name);
    setPrompt(starter.prompt);
    // Hand focus to the prompt so the next keystroke edits it or Enter builds it.
    requestAnimationFrame(() => promptRef.current?.focus());
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Cmd+Enter or Ctrl+Enter submits
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (prompt.trim() && !isSubmitting) {
        handleStartGeneration(e);
      }
      return;
    }
    // Enter without Shift also submits if prompt is single-line or short
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (prompt.trim() && !isSubmitting) {
        handleStartGeneration(e);
      }
    }
  };

  const confirmDeleteProject = async (id: string) => {
    try {
      await remove(id);
      setDeleteConfirmId(null);
    } catch (err) {
      alert(describeError(err, 'Failed to delete project'));
    }
  };

  const handleExportZip = async (project: (typeof projects)[number], e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      await exportZip(project);
    } catch (err) {
      alert(describeError(err, 'Failed to download project source code'));
    }
  };

  const handleStartGeneration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isSubmitting) return;

    if (isLoaded && !isSignedIn) {
      sessionStorage.setItem('shipshape_pending_prompt', prompt.trim());
      router.push('/sign-in?redirect_url=' + encodeURIComponent('/applications?autostart=true'));
      return;
    }

    await executeGeneration(prompt);
  };

  const deleteTarget = projects.find((p) => p.id === deleteConfirmId);

  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader>
        <span className="hidden lg:inline-flex items-center gap-2 h-8 px-3 rounded-full border border-line bg-surface text-caption font-medium text-ink-2">
          <span className="relative flex size-2" aria-hidden="true">
            <span className="absolute inset-0 rounded-full bg-success animate-ping opacity-60" />
            <span className="relative size-2 rounded-full bg-success" />
          </span>
          Agent ready
        </span>
      </AppHeader>

      <main className="flex-1 w-full">
        {/* Hero + composer */}
        <section className="relative overflow-hidden">
          <div className="bg-disco absolute inset-0 [mask-image:radial-gradient(ellipse_80%_70%_at_50%_0%,black,transparent)]" aria-hidden="true" />
          <div
            aria-hidden="true"
            className="absolute -top-40 left-1/2 h-80 w-[46rem] -translate-x-1/2 rounded-full bg-primary/20 blur-3xl"
          />

          <div className="relative mx-auto max-w-4xl px-4 sm:px-6 pt-14 pb-10 sm:pt-20">
            <div className="text-center">
              <p className="inline-flex items-center gap-2 h-8 px-3.5 rounded-full bg-inverse text-ink-inverse text-label font-semibold uppercase tracking-[0.14em] animate-fade-up">
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                New project
              </p>
              <h1 className="mt-6 font-display text-display-2xl font-bold tracking-[-0.03em] animate-fade-up [animation-delay:60ms]">
                What are we <span className="text-shine">building</span> today?
              </h1>
              <p className="mx-auto mt-5 max-w-2xl text-body-lg text-ink-2 animate-fade-up [animation-delay:120ms]">
                Describe the app in plain English. Shipshape plans the data model, writes a multi-file Next.js and
                TypeScript codebase, runs it in an isolated sandbox and repairs what fails.
              </p>
              <ul className="mt-6 flex flex-wrap items-center justify-center gap-2 animate-fade-up [animation-delay:160ms]">
                {[
                  { icon: Zap, label: 'Instant sandbox' },
                  { icon: Code2, label: 'Full source code' },
                  { icon: Download, label: 'Zip export' },
                ].map(({ icon: Icon, label }) => (
                  <li
                    key={label}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-line bg-surface/80 text-body-sm font-medium text-ink-2"
                  >
                    <Icon className="size-3.5 text-primary-ink" aria-hidden="true" />
                    {label}
                  </li>
                ))}
              </ul>
            </div>

            {/* Conversation so far */}
            {chatMessages.length > 1 && (
              <ol aria-live="polite" className="mt-10 space-y-4">
                {chatMessages.slice(1).map((msg, i) => (
                  <li
                    key={i}
                    className={cx('flex items-start gap-3 animate-fade-up', msg.role === 'user' ? 'justify-end' : 'justify-start')}
                  >
                    {msg.role === 'assistant' && (
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-inverse text-primary" aria-hidden="true">
                        <Bot className="size-4" />
                      </div>
                    )}
                    <div
                      className={cx(
                        'max-w-xl rounded-xl p-4 text-body-sm shadow-sm',
                        msg.role === 'user'
                          ? 'rounded-tr-sm bg-primary text-on-primary font-medium'
                          : 'rounded-tl-sm border border-line bg-surface text-ink space-y-2'
                      )}
                    >
                      <p>{msg.text}</p>
                      {msg.step && (
                        <p className="flex items-center gap-2 border-t border-line-subtle pt-2 text-caption text-ink-2">
                          <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                          {msg.step}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}

            {/* Composer */}
            <div className="mt-10 space-y-3 animate-fade-up [animation-delay:200ms]">
              {error && (
                <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-error/30 bg-error-subtle p-3.5 text-body-sm text-error-ink">
                  <span className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {error}
                  </span>
                  <IconButton label="Dismiss error" tone="danger" onClick={() => setError('')} className="-my-1.5 -mr-1.5">
                    <X className="size-4" />
                  </IconButton>
                </div>
              )}

              <form
                onSubmit={handleStartGeneration}
                className="accent-bar rounded-xl border border-line bg-elevated p-4 sm:p-6 shadow-lg transition-shadow duration-300 focus-within:shadow-[var(--shadow-lg),var(--shadow-glow)]"
              >
                <div className="grid gap-4">
                  <div>
                    <label htmlFor="project-name" className={labelClasses}>
                      Project name <span className="normal-case tracking-normal font-normal text-ink-3">(optional)</span>
                    </label>
                    <input
                      id="project-name"
                      type="text"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder="e.g. PulseMetrics Platform"
                      className={inputClasses()}
                    />
                  </div>

                  <div>
                    <label htmlFor="project-prompt" className={labelClasses}>
                      Describe your app
                    </label>
                    <textarea
                      id="project-prompt"
                      ref={promptRef}
                      rows={4}
                      required
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      onKeyDown={handleKeyDown}
                      disabled={isSubmitting}
                      aria-describedby="prompt-hint"
                      placeholder="Who uses it, which pages it has, what data it keeps and how the workflow goes…"
                      className={inputClasses('min-h-32! resize-y py-3 text-body-md! leading-relaxed')}
                    />
                  </div>
                </div>

                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p id="prompt-hint" className="text-caption text-ink-3">
                    <span className="font-mono text-ink-2">Next.js · React 19 · TypeScript</span>
                    <span className="hidden sm:inline">
                      {' '}· <kbd className="font-sans font-semibold text-ink-2">Enter</kbd> to build,{' '}
                      <kbd className="font-sans font-semibold text-ink-2">Shift+Enter</kbd> for a new line
                    </span>
                  </p>

                  <Button
                    type="submit"
                    size="lg"
                    disabled={!prompt.trim() || isSubmitting}
                    className="w-full sm:w-auto"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                        Creating project…
                      </>
                    ) : isLoaded && !isSignedIn ? (
                      <>
                        Sign in &amp; start building
                        <LogIn className="size-5" aria-hidden="true" />
                      </>
                    ) : (
                      <>
                        Start building
                        <Send className="size-5" aria-hidden="true" />
                      </>
                    )}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </section>

        {/* Blueprints */}
        <section aria-labelledby="blueprints-title" className="mx-auto max-w-4xl px-4 sm:px-6 pb-14">
          <div className="flex items-end justify-between gap-4">
            <h2 id="blueprints-title" className="font-display text-heading-lg font-semibold">
              Or start from a blueprint
            </h2>
            <p className="hidden sm:block text-caption text-ink-3">Fills in the prompt; edit before you build.</p>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {quickStarters.map((starter, i) => {
              const selected = prompt === starter.prompt;
              return (
                <button
                  key={starter.title}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectStarter(starter)}
                  style={{ animationDelay: `${240 + i * 50}ms` }}
                  className={cx(
                    'group flex items-start gap-4 rounded-xl border bg-surface p-4 sm:p-5 text-left animate-fade-up',
                    'transition-[transform,box-shadow,border-color,background-color] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md',
                    selected ? 'border-primary bg-primary-muted shadow-glow' : 'border-line hover:border-line-strong'
                  )}
                >
                  <span
                    className={cx(
                      'flex size-10 shrink-0 items-center justify-center rounded-lg transition-[background-color,color,transform] duration-200 group-hover:rotate-[-6deg]',
                      selected ? 'bg-primary text-on-primary' : 'bg-primary-subtle text-primary-ink group-hover:bg-primary group-hover:text-on-primary'
                    )}
                  >
                    {starter.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-display text-heading-md font-semibold">{starter.title}</span>
                    <span className="mt-1 block line-clamp-2 text-body-sm text-ink-2">{starter.prompt}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Recent projects */}
        <section aria-labelledby="recent-title" className="border-t border-line bg-surface/60">
          <div className="mx-auto max-w-4xl px-4 sm:px-6 py-14">
            <div className="flex items-end justify-between gap-4">
              <h2 id="recent-title" className="font-display text-heading-lg font-semibold">
                Recent projects
              </h2>
              <Link href="/projects" className="group inline-flex items-center gap-1.5 text-body-sm font-semibold text-primary-ink hover:text-ink">
                View all ({projects.length})
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="mt-5">
              {projectsStatus === 'signed-out' ? (
                <ErrorState
                  title="Sign in to see your projects"
                  message="Your projects are saved to your account."
                  onRetry={() => router.push('/sign-in?redirect_url=' + encodeURIComponent('/applications'))}
                  retryLabel="Sign in"
                />
              ) : projectsStatus === 'error' ? (
                <ErrorState title="Projects could not load" message={projectsError ?? 'Please try again.'} onRetry={reloadProjects} />
              ) : projectsStatus === 'loading' ? (
                <div role="status" aria-label="Loading projects" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-40" />
                  ))}
                </div>
              ) : projects.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line-strong p-8 text-center text-body-sm text-ink-2">
                  No projects yet. Describe your idea above to start your first one.
                </p>
              ) : (
                <ul className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {projects.slice(0, 3).map((p) => (
                    <li
                      key={p.id}
                      className="group relative flex flex-col justify-between gap-4 rounded-xl border border-line bg-surface p-5 shadow-sm transition-[transform,box-shadow,border-color] duration-200 ease-out hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md focus-within:border-line-strong"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <StatusBadge status={p.status} />
                          <time dateTime={p.updatedAt} className="text-caption text-ink-3">
                            {new Date(p.updatedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                          </time>
                        </div>
                        <h3 className="truncate font-display text-heading-md font-semibold">
                          {/* The title link covers the whole card; the action buttons sit above it. */}
                          <Link
                            href={`/workspace/${p.id}`}
                            className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:shadow-focus"
                          >
                            {p.name}
                          </Link>
                        </h3>
                        <p className="line-clamp-2 text-body-sm text-ink-2">
                          {p.description && p.description.trim().toLowerCase() === p.name.trim().toLowerCase()
                            ? `App: "${p.description}"`
                            : p.description}
                        </p>
                      </div>

                      <div className="flex items-center justify-between border-t border-line-subtle pt-3">
                        <div className="relative z-10 flex items-center -ml-2">
                          <IconButton
                            label={`Download ${p.name} source (.zip)`}
                            onClick={(e) => handleExportZip(p, e)}
                            disabled={exportingId === p.id}
                          >
                            {exportingId === p.id ? <Loader2 className="size-4 animate-spin text-primary" /> : <Download className="size-4" />}
                          </IconButton>
                          <IconButton
                            label={`Delete ${p.name}`}
                            tone="danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              setDeleteConfirmId(p.id);
                            }}
                          >
                            <Trash2 className="size-4" />
                          </IconButton>
                        </div>
                        <span className="inline-flex items-center gap-1 text-body-sm font-semibold text-ink-2 transition-[color,transform] duration-200 group-hover:translate-x-0.5 group-hover:text-primary-ink" aria-hidden="true">
                          Open
                          <ArrowRight className="size-4" />
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      </main>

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
            <Button variant="danger" onClick={() => deleteConfirmId && confirmDeleteProject(deleteConfirmId)}>
              <Trash2 className="size-4" aria-hidden="true" />
              Delete project
            </Button>
          </>
        }
      />

      <AppFooter />
    </div>
  );
}
