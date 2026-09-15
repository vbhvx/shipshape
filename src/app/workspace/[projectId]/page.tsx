'use client';

import React, { useState, useEffect, use, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import WorkspaceHeader from '@/components/workspace/WorkspaceHeader';
import ChatIterationPanel from '@/components/workspace/ChatIterationPanel';
import PlanSpecPanel from '@/components/workspace/PlanSpecPanel';
import VersionDiffPanel from '@/components/workspace/VersionDiffPanel';
import LivePreviewPanel from '@/components/workspace/LivePreviewPanel';
import CodeInspectorPanel from '@/components/workspace/CodeInspectorPanel';
import DiagnosticsPanel from '@/components/workspace/DiagnosticsPanel';
import TabButton from '@/components/workspace/TabButton';
import ErrorState from '@/components/ui/ErrorState';
import LoadingState from '@/components/ui/LoadingState';
import { cx } from '@/components/ui/cx';
import { projectsApi, runsApi, type RunDetail } from '@/lib/api/projects';
import { describeError } from '@/lib/api/client';
import { isRunStale, isTerminalStatus, RUN_STALE_AFTER_MS } from '@/lib/runs/status';
import { exportFileName } from '@/lib/format';
import {
  Project,
  ProjectSpecification,
  ProjectVersion,
  GeneratedFile,
  GenerationRun,
  GenerationEvent,
  BuildLog,
  BuildCheckResult,
} from '@/types';
import { MessageSquare, FileText, History, Eye, Code2, Terminal } from 'lucide-react';

/** A run still worth streaming: not finished and not abandoned by a dead instance. */
const isLiveRun = (run: GenerationRun) => !isTerminalStatus(run.status) && !isRunStale(run);

/**
 * Stands in for a run while its generate/modify request is open. The server runs
 * the whole job inside that request, so there is no real run id to poll or
 * stream until it returns; the request itself is the bound.
 */
const PROVISIONAL_RUN_PREFIX = 'pending_';
const isProvisional = (runId?: string) => !runId || runId.startsWith(PROVISIONAL_RUN_PREFIX);

function WorkspaceContent({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramRunId = searchParams.get('runId');
  const activeEventSourceRef = useRef<EventSource | null>(null);
  // The run whose end has already been handled: the SSE status and done frames, the poll
  // and the request's own response can each report the same ending.
  const finishedRunIdRef = useRef<string | null>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string>('');
  const [files, setFiles] = useState<GeneratedFile[]>([]);
  const [selectedFile, setSelectedFile] = useState<GeneratedFile | null>(null);
  const [specification, setSpecification] = useState<ProjectSpecification | null>(null);

  // Active generation/modification run state
  const [activeRun, setActiveRun] = useState<GenerationRun | null>(null);
  const [events, setEvents] = useState<GenerationEvent[]>([]);
  const [logs, setLogs] = useState<BuildLog[]>([]);
  const [buildResults, setBuildResults] = useState<BuildCheckResult[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  const [previewRefreshTrigger, setPreviewRefreshTrigger] = useState(0);

  // Tabs
  const [leftTab, setLeftTab] = useState<'chat' | 'plan' | 'versions'>('chat');
  const [rightTab, setRightTab] = useState<'preview' | 'code' | 'logs'>('preview');
  // Below 768px only one side fits; this picks which.
  const [mobilePane, setMobilePane] = useState<'agent' | 'output'>('agent');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  /** Applies a run's diagnostics; empty lists from the server never wipe what is shown. */
  const applyRunDetail = (detail: RunDetail, { includeRun = true } = {}) => {
    if (includeRun && detail.run) setActiveRun(detail.run);
    if (detail.events?.length) setEvents(detail.events);
    if (detail.buildResults) setBuildResults(detail.buildResults);
    if (detail.buildLogs) setLogs(detail.buildLogs);
  };

  const showVersionFiles = async (versionId: string) => {
    const versionFiles = await projectsApi.files(projectId, versionId);
    setFiles(versionFiles);
    setSelectedFile(versionFiles[0] || null);
  };

  /** Re-reads versions, files, project state and the tracked run's diagnostics after a run ends. */
  const reloadVersionsAndFiles = async () => {
    try {
      const projectVersions = await projectsApi.versions(projectId);
      if (projectVersions.length > 0) {
        setVersions(projectVersions);
        setActiveVersionId(projectVersions[0].id);
        await showVersionFiles(projectVersions[0].id);
      }

      const detail = await projectsApi.get(projectId);
      setProject(detail.project);
      if (detail.specification) setSpecification(detail.specification);
      if (detail.activeRun) setActiveRun(detail.activeRun);

      const runToFetch = activeRun?.id || paramRunId;
      if (runToFetch) {
        applyRunDetail(await runsApi.get(runToFetch), { includeRun: false });
      }
    } catch (err) {
      // A failed refresh keeps the last good state on screen; the next run end retries.
      console.warn('Workspace refresh failed:', describeError(err));
    }
  };

  /** Handles a run's end once, whichever channel (stream, poll, response) reports it first. */
  const finishRun = (runId: string) => {
    if (finishedRunIdRef.current === runId) return;
    finishedRunIdRef.current = runId;
    activeEventSourceRef.current?.close();
    activeEventSourceRef.current = null;
    setIsProcessing(false);
    void reloadVersionsAndFiles();
    setPreviewRefreshTrigger((k) => k + 1);
  };

  // Stream progress for a running generation (SSE), with polling below as the fallback.
  const connectSSE = (runId: string) => {
    activeEventSourceRef.current?.close();
    finishedRunIdRef.current = null;

    setIsProcessing(true);
    const eventSource = new EventSource(runsApi.eventsUrl(runId));
    activeEventSourceRef.current = eventSource;

    eventSource.addEventListener('message', (e) => {
      try {
        const evt = JSON.parse(e.data) as GenerationEvent;
        setEvents((prev) => (prev.some((existing) => existing.id === evt.id) ? prev : [...prev, evt]));
      } catch {
        // A malformed frame is skipped; the polling fallback re-reads the full event list.
      }
    });

    eventSource.addEventListener('status', (e) => {
      try {
        const { status } = JSON.parse(e.data) as { status: GenerationRun['status'] };
        setActiveRun((prev) => (prev ? { ...prev, status } : null));
        if (isTerminalStatus(status)) finishRun(runId);
      } catch {
        // As above: polling keeps the status right if a frame cannot be read.
      }
    });

    eventSource.addEventListener('done', () => {
      finishRun(runId);
    });

    eventSource.addEventListener('error', async () => {
      eventSource.close();
      activeEventSourceRef.current = null;
      try {
        const detail = await runsApi.get(runId);
        setActiveRun(detail.run);
        if (isTerminalStatus(detail.run.status)) {
          finishRun(runId);
          return;
        }
      } catch {
        // The stream and the read both failed; release the lock below so the user can retry.
      }
      setIsProcessing(false);
    });
  };

  // Handle iterative modification prompt (or initial generation if no base version yet)
  const handleSendMessage = async (text: string) => {
    if (isProcessing) return;
    setIsProcessing(true);

    try {
      const hasBaseVersion = !!activeVersionId && versions.length > 0;

      // Provisional run so the polling fallback does not re-read the previous, finished run.
      setActiveRun({
        id: PROVISIONAL_RUN_PREFIX + Date.now(),
        projectId,
        runType: hasBaseVersion ? 'modification' : 'generation',
        status: 'generating',
        modelProvider: 'deterministic',
        modelIdentifier: 'engine',
        attemptCount: 1,
        prompt: text,
        startedAt: new Date().toISOString(),
      });

      const started = hasBaseVersion
        ? await projectsApi.modify(projectId, text, activeVersionId)
        : await projectsApi.generate(projectId, text);

      if (started.run) setActiveRun(started.run);

      if (started.runId) {
        try {
          applyRunDetail(await runsApi.get(started.runId), { includeRun: false });
        } catch (err) {
          console.warn('Run details could not be loaded:', describeError(err));
        }
      }

      if (isTerminalStatus(started.status || started.run?.status || '')) {
        finishRun(started.runId);
      } else {
        connectSSE(started.runId);
      }
    } catch (err) {
      alert(`Execution error: ${describeError(err)}`);
      setIsProcessing(false);
      await reloadVersionsAndFiles();
    }
  };

  // Watchdog for streamed runs: release the UI lock if no terminal status arrives within the
  // server's stale threshold. A provisional run is bounded by its own request instead.
  useEffect(() => {
    if (!isProcessing || isProvisional(activeRun?.id)) return;
    const timeout = setTimeout(() => {
      setIsProcessing(false);
      void reloadVersionsAndFiles();
    }, RUN_STALE_AFTER_MS);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProcessing, activeRun?.id]);

  // Initial load
  useEffect(() => {
    let ignore = false;
    async function loadWorkspace() {
      try {
        setLoading(true);
        const detail = await projectsApi.get(projectId);
        if (ignore) return;
        setProject(detail.project);
        setSpecification(detail.specification);

        const projectVersions = await projectsApi.versions(projectId);
        if (ignore) return;
        setVersions(projectVersions);
        const activeV = detail.project.activeVersionId || projectVersions[0]?.id;
        setActiveVersionId(activeV ?? '');
        if (activeV) await showVersionFiles(activeV);

        // Resume a run named in the URL, or the project's latest one.
        const runIdToTrack = paramRunId || detail.activeRun?.id;
        if (runIdToTrack) {
          try {
            const run = await runsApi.get(runIdToTrack);
            applyRunDetail(run);
            if (isLiveRun(run.run)) {
              setIsProcessing(true);
              connectSSE(runIdToTrack);
            }
          } catch (err) {
            console.warn('Run details could not be loaded:', describeError(err));
          }
        }

        // Autostart the first generation when arriving from the prompt page with nothing built yet.
        const shouldAutostart = searchParams.get('autostart') === 'true';
        if (shouldAutostart && !runIdToTrack && projectVersions.length === 0 && detail.project.description) {
          void handleSendMessage(detail.project.description);
        }
      } catch (err) {
        if (!ignore) setError(describeError(err, 'Unable to load project workspace.'));
      } finally {
        if (!ignore) setLoading(false);
      }
    }

    loadWorkspace();
    return () => {
      ignore = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, paramRunId]);

  // Close the event stream on unmount
  useEffect(() => {
    return () => {
      activeEventSourceRef.current?.close();
      activeEventSourceRef.current = null;
    };
  }, []);

  // Polling fallback while a real run streams (covers dropped streams and proxies that buffer SSE)
  useEffect(() => {
    if (!isProcessing || !activeRun || isProvisional(activeRun.id)) return;
    const runId = activeRun.id;

    const interval = setInterval(async () => {
      try {
        const detail = await runsApi.get(runId);
        applyRunDetail(detail);
        if (isTerminalStatus(detail.run.status)) finishRun(runId);
      } catch {
        // A transient failure; the next tick retries and the stream may still report the end.
      }
    }, 1500);

    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProcessing, activeRun?.id]);

  const handleSelectVersion = async (versionId: string) => {
    setActiveVersionId(versionId);
    try {
      await showVersionFiles(versionId);
    } catch (err) {
      alert(`Could not open that version: ${describeError(err)}`);
    }
  };

  const handleRestoreVersion = async (targetVersionId: string) => {
    if (!confirm('Restore this snapshot to a new version?')) return;
    try {
      const restored = await projectsApi.restore(projectId, targetVersionId);
      await reloadVersionsAndFiles();
      alert(`Restored to new Version ${restored.versionNumber}`);
    } catch (err) {
      alert(`Restore failed: ${describeError(err)}`);
    }
  };

  const handleExport = async () => {
    try {
      setIsExporting(true);
      await projectsApi.exportZip(projectId, exportFileName(project?.name ?? 'project'), activeVersionId || undefined);
    } catch (err) {
      alert(`Export failed: ${describeError(err)}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleRestartSandbox = async () => {
    try {
      setIsRestarting(true);
      await projectsApi.startRuntime(projectId);
      alert('Sandbox runtime successfully restarted.');
    } catch (err) {
      alert(`Restart failed: ${describeError(err)}`);
    } finally {
      setIsRestarting(false);
    }
  };

  const handleCancelRun = async () => {
    if (!activeRun) return;
    try {
      await runsApi.cancel(activeRun.id);
    } catch (err) {
      alert(`Cancel failed: ${describeError(err)}`);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingState label="Opening workspace…" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="min-h-screen bg-disco flex items-center justify-center p-6">
        <ErrorState
          title="Project not found"
          message={error || 'Unable to load project workspace.'}
          onRetry={() => router.push('/projects')}
          retryLabel="Back to projects"
        />
      </div>
    );
  }

  const tabBar = 'h-11 shrink-0 border-b border-line bg-surface px-2 flex items-stretch gap-0.5 overflow-x-auto scrollbar-none';
  const tabCount = 'rounded-full bg-line-subtle px-1.5 text-caption font-medium text-ink-2';

  return (
    <div className="h-dvh flex flex-col bg-canvas overflow-hidden">
      <WorkspaceHeader
        project={project}
        versions={versions}
        activeVersionId={activeVersionId}
        onSelectVersion={handleSelectVersion}
        onExport={handleExport}
        onRestartSandbox={handleRestartSandbox}
        isExporting={isExporting}
        isRestarting={isRestarting}
      />

      {/* Phone: choose which half of the workspace to show */}
      <div role="group" aria-label="Workspace pane" className="md:hidden grid grid-cols-2 gap-1 p-1.5 border-b border-line bg-canvas">
        {(
          [
            { id: 'agent', label: 'Agent & plan', icon: MessageSquare },
            { id: 'output', label: 'Preview & code', icon: Eye },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={mobilePane === id}
            onClick={() => setMobilePane(id)}
            className={cx(
              'h-10 rounded-md inline-flex items-center justify-center gap-2 text-body-sm font-semibold transition-colors',
              mobilePane === id ? 'bg-inverse text-ink-inverse' : 'text-ink-2 hover:bg-primary-muted'
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Left: chat / plan / versions */}
        <section
          aria-label="Agent"
          className={cx(
            'w-full md:w-[400px] lg:w-[460px] xl:w-[500px] border-r border-line flex-col shrink-0 bg-canvas',
            mobilePane === 'agent' ? 'flex' : 'hidden md:flex'
          )}
        >
          <div className={tabBar}>
            <TabButton active={leftTab === 'chat'} onClick={() => setLeftTab('chat')}>
              <MessageSquare className="size-4" aria-hidden="true" />
              <span>Agent</span>
              {isProcessing && (
                <span className="relative flex size-2" role="img" aria-label="Working">
                  <span className="absolute inset-0 rounded-full bg-primary animate-ping" />
                  <span className="relative size-2 rounded-full bg-primary" />
                </span>
              )}
            </TabButton>
            <TabButton active={leftTab === 'plan'} onClick={() => setLeftTab('plan')}>
              <FileText className="size-4" aria-hidden="true" />
              <span>Plan</span>
            </TabButton>
            <TabButton active={leftTab === 'versions'} onClick={() => setLeftTab('versions')}>
              <History className="size-4" aria-hidden="true" />
              <span>History</span>
              <span className={tabCount}>{versions.length}</span>
            </TabButton>
          </div>

          <div className="flex-1 overflow-hidden">
            {leftTab === 'chat' && (
              <ChatIterationPanel
                onSendMessage={handleSendMessage}
                isProcessing={isProcessing}
                activeRun={activeRun}
                events={events}
                prompt={project?.description || specification?.description}
                projectName={project?.name}
                onCancelRun={handleCancelRun}
              />
            )}
            {leftTab === 'plan' && <PlanSpecPanel specification={specification} />}
            {leftTab === 'versions' && (
              <VersionDiffPanel
                projectId={projectId}
                versions={versions}
                activeVersionId={activeVersionId}
                onRestoreVersion={handleRestoreVersion}
                isRestoring={false}
              />
            )}
          </div>
        </section>

        {/* Right: preview / code / diagnostics */}
        <section
          aria-label="Output"
          className={cx('flex-1 min-w-0 flex-col overflow-hidden bg-canvas', mobilePane === 'output' ? 'flex' : 'hidden md:flex')}
        >
          <div className={tabBar}>
            <TabButton active={rightTab === 'preview'} onClick={() => setRightTab('preview')}>
              <Eye className="size-4" aria-hidden="true" />
              <span>Preview</span>
            </TabButton>
            <TabButton active={rightTab === 'code'} onClick={() => setRightTab('code')}>
              <Code2 className="size-4" aria-hidden="true" />
              <span>Code</span>
              <span className={tabCount}>{files.length}</span>
            </TabButton>
            <TabButton active={rightTab === 'logs'} onClick={() => setRightTab('logs')}>
              <Terminal className="size-4" aria-hidden="true" />
              <span>Diagnostics</span>
            </TabButton>
          </div>

          <div className="flex-1 overflow-hidden">
            {rightTab === 'preview' && (
              <LivePreviewPanel
                projectId={projectId}
                isRunning={project?.status === 'running' || !!activeVersionId}
                activeVersionId={activeVersionId}
                refreshTrigger={previewRefreshTrigger}
              />
            )}
            {rightTab === 'code' && (
              <CodeInspectorPanel
                files={files}
                selectedFile={selectedFile}
                onSelectFile={(f) => setSelectedFile(f)}
              />
            )}
            {rightTab === 'logs' && (
              <DiagnosticsPanel
                logs={logs}
                buildResults={buildResults}
                onTriggerRepair={() => handleSendMessage('Diagnose build failure and fix errors')}
                isRepairing={isProcessing}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

export default function WorkspacePage(props: { params: Promise<{ projectId: string }> }) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
        <LoadingState label="Opening workspace…" />
      </div>
      }
    >
      <WorkspaceContent params={props.params} />
    </Suspense>
  );
}
