'use client';

import React from 'react';
import { ProjectSpecification } from '@/types';
import { FileText, CheckCircle2, ShieldCheck, Database, Layout, Sparkles } from 'lucide-react';

interface PlanSpecPanelProps {
  specification?: ProjectSpecification | null;
  onUpdateSpec?: (spec: Partial<ProjectSpecification>) => void;
}

export default function PlanSpecPanel({ specification }: PlanSpecPanelProps) {
  if (!specification) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center">
        <FileText className="size-8 text-ink-3" aria-hidden="true" />
        <p className="text-body-sm text-ink-2 max-w-xs">No plan yet. Send a prompt and the agent writes the plan before it codes.</p>
      </div>
    );
  }

  const sectionTitle = 'flex items-center gap-2 font-display text-body-md font-semibold';
  const item = 'rounded-lg border border-line bg-surface p-3.5 shadow-sm';

  return (
    <div className="h-full overflow-y-auto p-4 sm:p-5 space-y-7">
      <div className="accent-bar overflow-hidden rounded-lg border border-line bg-surface p-5 pt-6 space-y-2 shadow-sm">
        <p className="text-label font-semibold uppercase tracking-[0.12em] text-primary-ink">Specification · v{specification.versionNumber}</p>
        <p className="text-body-sm text-ink-2">{specification.description}</p>
        {specification.targetUsers?.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="Target users">
            {specification.targetUsers.map((user) => (
              <li key={user} className="inline-flex h-6 items-center rounded-full bg-primary-subtle px-2.5 text-caption font-medium text-primary-ink">
                {user}
              </li>
            ))}
          </ul>
        )}
      </div>

      <section className="space-y-3">
        <h3 className={sectionTitle}>
          <Layout className="size-4 text-primary-ink" aria-hidden="true" />
          Routes
        </h3>
        <ul className="space-y-2">
          {specification.routes?.map((route) => (
            <li key={route.path} className={item}>
              <div className="flex items-center justify-between gap-2">
                <code className="font-mono text-body-sm font-medium">{route.path}</code>
                <span className="text-caption text-ink-2">{route.name}</span>
              </div>
              <p className="mt-0.5 text-caption text-ink-3">{route.description}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className={sectionTitle}>
          <Sparkles className="size-4 text-primary-ink" aria-hidden="true" />
          Features
        </h3>
        <ul className="space-y-2">
          {specification.features?.map((feat) => (
            <li key={feat.id} className={`${item} flex items-start gap-2.5`}>
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              <div>
                <p className="text-body-sm font-medium">{feat.name}</p>
                <p className="mt-0.5 text-caption text-ink-3">{feat.description}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className={sectionTitle}>
          <Database className="size-4 text-primary-ink" aria-hidden="true" />
          Data model
        </h3>
        <ul className="space-y-2">
          {specification.dataEntities?.map((entity) => (
            <li key={entity.name} className={`${item} space-y-2`}>
              <p className="text-body-sm font-semibold">{entity.name}</p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 font-mono text-caption">
                {entity.fields?.map((f) => (
                  <li key={f.name} className="rounded-sm bg-canvas px-2 py-1 text-ink-3">
                    <span className="text-ink">{f.name}</span>: {f.type}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className={sectionTitle}>
          <ShieldCheck className="size-4 text-primary-ink" aria-hidden="true" />
          Acceptance criteria
        </h3>
        <ul className="space-y-1.5">
          {specification.acceptanceCriteria?.map((crit, idx) => (
            <li key={idx} className="flex items-start gap-2 text-body-sm text-ink-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
              {crit}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
