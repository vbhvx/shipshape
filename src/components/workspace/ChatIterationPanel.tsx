'use client';

import React, { useState, useMemo } from 'react';
import { isTerminalStatus } from '@/lib/runs/status';
import { Send, Loader2, Zap, XCircle, User, Bot, Check, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { GenerationEvent, GenerationRun } from '@/types';

interface ChatIterationPanelProps {
  onSendMessage: (message: string) => void;
  isProcessing: boolean;
  activeRun?: GenerationRun | null;
  events?: GenerationEvent[];
  onCancelRun?: () => void;
  prompt?: string;
  projectName?: string;
}

export default function ChatIterationPanel({
  onSendMessage,
  isProcessing,
  activeRun,
  events = [],
  onCancelRun,
  prompt,
  projectName,
}: ChatIterationPanelProps) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<
    // isWorking: the run is in progress. awaitingOutcome: processing stopped (e.g. the watchdog)
    // before the run reported a final status, so the text is updated again when it does.
    { id: string; role: 'user' | 'assistant'; text: string; timestamp: string; isWorking?: boolean; awaitingOutcome?: boolean }[]
  >([]);

  const quickPrompts = [
    'Add dark mode toggle and persistence',
    'Add status badge filters and search input',
    'Add CSV and JSON data export buttons',
    'Improve mobile responsiveness and card spacing',
  ];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isProcessing) return;
    const text = input.trim();
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    setMessages((prev) => [
      ...prev,
      { id: 'usr_' + Date.now(), role: 'user', text, timestamp: now },
      {
        id: 'ast_' + Date.now(),
        role: 'assistant',
        text: `Analyzing instruction: "${text}". Synthesizing code changes and verifying build...`,
        timestamp: now,
        isWorking: true,
      },
    ]);

    onSendMessage(text);
    setInput('');
  };

  const handleQuickPrompt = (qText: string) => {
    if (isProcessing) return;
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    setMessages((prev) => [
      ...prev,
      { id: 'usr_' + Date.now(), role: 'user', text: qText, timestamp: now },
      {
        id: 'ast_' + Date.now(),
        role: 'assistant',
        text: `Analyzing instruction: "${qText}". Synthesizing code changes and verifying build...`,
        timestamp: now,
        isWorking: true,
      },
    ]);

    onSendMessage(qText);
  };

  // The assistant's reply reflects how the run really ended, never an assumed success.
  React.useEffect(() => {
    if (isProcessing) return;
    const status = activeRun?.status;
    const finished = status !== undefined && isTerminalStatus(status);
    const kind = activeRun?.runType === 'modification' ? 'Modification' : 'Generation';
    const text = !finished
      ? 'Still finishing on the server. This message updates when the run ends.'
      : status === 'completed'
        ? `${kind} built, checked and published as a new version.`
        : status === 'cancelled'
          ? `${kind} cancelled. Nothing was published.`
          : `${kind} failed: ${activeRun?.errorMessage || 'the build did not pass its checks.'}`;

    setMessages((prev) =>
      prev.map((m) =>
        m.isWorking || m.awaitingOutcome ? { ...m, isWorking: false, awaitingOutcome: !finished, text } : m
      )
    );
  }, [isProcessing, activeRun?.status, activeRun?.errorMessage, activeRun?.runType]);

  const progressSteps = [
    { key: 'planning', label: 'Plan' },
    { key: 'generating', label: 'Code' },
    { key: 'validating', label: 'Check' },
    { key: 'repairing', label: 'Repair' },
    { key: 'starting_sandbox', label: 'Run' },
    { key: 'completed', label: 'Ready' },
  ];

  const getStepIndex = (status?: string) => {
    switch (status) {
      case 'planning':
        return 1;
      case 'generating':
        return 2;
      case 'validating':
        return 3;
      case 'repairing':
        return 4;
      case 'starting_sandbox':
        return 5;
      case 'completed':
        return 6;
      default:
        return 0;
    }
  };

  const currentStatus = activeRun?.status;
  const activeStepIdx = getStepIndex(currentStatus);

  // Strictly deduplicate event stream to prevent identical log messages
  const uniqueEvents = useMemo(() => {
    const seen = new Set<string>();
    const result: GenerationEvent[] = [];
    for (const evt of events) {
      const key = `${evt.eventType}:${evt.message.trim()}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(evt);
      }
    }
    return result;
  }, [events]);

  const eventTone = (type: GenerationEvent['eventType']) =>
    type === 'error'
      ? 'border-l-error bg-error-subtle text-error-ink'
      : type === 'preview_ready' || type === 'step_completed'
        ? 'border-l-success bg-surface text-ink'
        : type === 'repair_attempt'
          ? 'border-l-warning bg-surface text-ink'
          : 'border-l-line-strong bg-surface text-ink-2';

  const bubbleMeta = 'flex items-center justify-between gap-2 text-caption text-ink-3';
  const avatar = 'flex size-8 shrink-0 items-center justify-center rounded-lg mt-0.5';

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Run progress */}
      <div className="p-4 border-b border-line bg-surface space-y-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-label font-semibold uppercase tracking-[0.12em] text-ink-2">
            {isProcessing ? 'Run in progress' : currentStatus ? `Last run · ${currentStatus.replace('_', ' ')}` : 'Run progress'}
          </p>
          {isProcessing && onCancelRun && (
            <Button variant="secondary" size="sm" onClick={onCancelRun} className="h-8! px-2.5! text-caption!">
              <XCircle className="size-3.5" aria-hidden="true" />
              Cancel run
            </Button>
          )}
        </div>

        <ol className="grid grid-cols-6 gap-1" aria-label="Run steps">
          {progressSteps.map((step, idx) => {
            const isCompleted = activeStepIdx > idx + 1 || currentStatus === 'completed';
            const isCurrent = activeStepIdx === idx + 1 && currentStatus !== 'completed';
            return (
              <li key={step.key} aria-current={isCurrent ? 'step' : undefined} className="space-y-1.5">
                <div
                  className={cx(
                    'h-1.5 rounded-full transition-colors duration-300',
                    isCurrent ? 'bg-primary animate-pulse' : isCompleted ? 'bg-ink' : 'bg-line'
                  )}
                />
                <div
                  className={cx(
                    'flex items-center gap-1 text-caption truncate',
                    isCurrent ? 'font-semibold text-primary-ink' : isCompleted ? 'font-medium text-ink' : 'text-ink-3'
                  )}
                >
                  {isCompleted && <Check className="size-3 shrink-0" aria-hidden="true" />}
                  {step.label}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Conversation and run events */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3" aria-live="polite">
        {prompt && (
          <div className="flex gap-3 items-start animate-fade-up">
            <div className={cx(avatar, 'bg-inverse text-ink-inverse')} aria-hidden="true">
              <User className="size-4" />
            </div>
            <div className="flex-1 rounded-xl rounded-tl-sm border border-line bg-surface p-3.5 space-y-1 shadow-sm">
              <div className={bubbleMeta}>
                <span className="font-semibold uppercase tracking-wider">Original brief</span>
              </div>
              <p className="text-body-sm text-ink">{prompt}</p>
            </div>
          </div>
        )}

        {prompt && (
          <div className="flex gap-3 items-start animate-fade-up [animation-delay:60ms]">
            <div className={cx(avatar, 'bg-primary text-on-primary')} aria-hidden="true">
              <Bot className="size-4" />
            </div>
            <div className="flex-1 rounded-xl rounded-tl-sm border border-primary/25 bg-primary-muted p-3.5 space-y-1">
              <div className={bubbleMeta}>
                <span className="font-semibold text-ink">Shipshape agent</span>
                <span>Architecture</span>
              </div>
              <p className="text-body-sm text-ink-2">
                I built a Next.js App Router codebase for <strong className="font-semibold text-ink">{projectName || 'your application'}</strong> with
                domain-specific entities, interactive controls, local storage persistence, and a verified compile.
              </p>
            </div>
          </div>
        )}

        {uniqueEvents.length === 0 && !prompt ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 gap-3">
            <div className="flex size-12 items-center justify-center rounded-xl bg-primary text-on-primary shadow-glow rotate-[-4deg]">
              <Zap className="size-6" aria-hidden="true" />
            </div>
            <p className="font-display text-heading-md font-semibold">Describe or iterate on your app</p>
            <p className="text-body-sm text-ink-2 max-w-xs">
              Ask for a change below. Shipshape reads the code, makes targeted edits and checks the build automatically.
            </p>
          </div>
        ) : (
          uniqueEvents.map((evt) => (
            <div key={evt.id} className={cx('rounded-md border border-line border-l-[3px] px-3 py-2.5 animate-fade-in', eventTone(evt.eventType))}>
              <div className="flex items-center justify-between gap-2 text-caption text-ink-3 mb-0.5">
                <span className="font-mono uppercase tracking-wider">{evt.eventType.replace('_', ' ')}</span>
                <time dateTime={evt.createdAt}>
                  {new Date(evt.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </time>
              </div>
              <p className="text-body-sm font-medium">{evt.message}</p>
            </div>
          ))
        )}

        {messages.map((m) => (
          <div key={m.id} className={cx('flex gap-3 items-start animate-fade-up', m.role === 'user' && 'flex-row-reverse')}>
            <div
              className={cx(avatar, m.role === 'user' ? 'bg-inverse text-ink-inverse' : 'bg-primary text-on-primary')}
              aria-hidden="true"
            >
              {m.role === 'user' ? <User className="size-4" /> : <Bot className="size-4" />}
            </div>
            <div
              className={cx(
                'flex-1 rounded-xl p-3.5 space-y-1',
                m.role === 'user'
                  ? 'rounded-tr-sm bg-inverse text-ink-inverse'
                  : 'rounded-tl-sm border border-line bg-surface shadow-sm'
              )}
            >
              <div className={cx(bubbleMeta, m.role === 'user' && 'text-ink-inverse-2')}>
                <span className="font-semibold uppercase tracking-wider">{m.role === 'user' ? 'You' : 'Shipshape agent'}</span>
                <span>{m.timestamp}</span>
              </div>
              <div className="flex items-start gap-2">
                {m.isWorking && <Loader2 className="mt-0.5 size-4 animate-spin text-primary shrink-0" aria-hidden="true" />}
                <p className={cx('text-body-sm', m.role === 'assistant' && (m.isWorking ? 'text-ink-2' : 'text-ink font-medium'))}>
                  {m.text}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Suggested changes */}
      <div className="px-4 pt-3 pb-2 border-t border-line bg-surface">
        <p className="text-label font-semibold uppercase tracking-[0.12em] text-ink-3 mb-2">Try a change</p>
        <div className="flex gap-1.5 overflow-x-auto scrollbar-none -mx-4 px-4 pb-1">
          {quickPrompts.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => handleQuickPrompt(q)}
              disabled={isProcessing}
              className="inline-flex shrink-0 items-center gap-1 h-8 px-3 rounded-full border border-line bg-canvas text-caption font-medium text-ink-2 transition-[border-color,color,background-color] hover:border-primary hover:text-ink hover:bg-primary-muted disabled:opacity-45 disabled:pointer-events-none focus-visible:outline-none focus-visible:shadow-focus"
            >
              <Plus className="size-3" aria-hidden="true" />
              {q}
            </button>
          ))}
        </div>
      </div>

      {/* Instruction input */}
      <form onSubmit={handleSubmit} className="p-3 bg-surface">
        <label htmlFor="agent-instruction" className="sr-only">Instruction for the agent</label>
        <div className="flex items-center gap-2 rounded-lg border border-line-strong bg-surface p-1.5 pl-3.5 transition-[border-color,box-shadow] focus-within:border-primary focus-within:shadow-focus">
          <input
            id="agent-instruction"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isProcessing}
            placeholder={isProcessing ? 'The agent is working on the code…' : 'Ask for a change, a feature or a fix…'}
            className="min-w-0 flex-1 bg-transparent text-body-sm text-ink placeholder:text-ink-3 focus:outline-none disabled:opacity-60"
          />
          <Button type="submit" size="sm" disabled={!input.trim() || isProcessing} aria-label="Send instruction" className="px-3!">
            {isProcessing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Send className="size-4" aria-hidden="true" />}
          </Button>
        </div>
      </form>
    </div>
  );
}
