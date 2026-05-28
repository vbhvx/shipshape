import Link from 'next/link';
import { Check, Circle } from 'lucide-react';
import { loadFlowContext } from '@/lib/flow/context';
import { getChecklist, getDashboardData } from '@/lib/flow/store';
import { isEmailVerified } from '@/components/flow/EmailStatus';
import { PLANS, METRIC_LABELS, type PlanId, type UsageMetric } from '@/lib/flow/plans';
import { Card, Meter, PageHeader, btnGhost, btnPrimary } from '@/components/flow/ui';

export const metadata = { title: 'Dashboard | Shipshape' };

const ACTION_LABELS: Record<string, string> = {
  project_created: 'Created a project',
  generation_started: 'Started a build',
  modification_started: 'Requested a change',
  plan_requested: 'Planned an app',
  project_exported: 'Exported source',
  project_duplicated: 'Duplicated a project',
  version_restored: 'Restored a version',
  runtime_started: 'Started a preview',
};

export default async function DashboardPage() {
  const { user, subscription } = await loadFlowContext();
  const plan = PLANS[subscription.plan as PlanId];
  const [data, checklist] = await Promise.all([getDashboardData(user.id), isEmailVerified().then((v) => getChecklist(user.id, v))]);
  const done = checklist.filter((c) => c.done).length;

  const stats = [
    { label: 'Projects', value: data.usage.projects },
    { label: 'Builds this month', value: data.usage.builds },
    { label: 'AI requests this month', value: data.usage.ai },
    { label: 'Unread notifications', value: data.unread },
    { label: 'Open conversations', value: data.openThreads },
  ];

  return (
    <>
      <PageHeader title={`Welcome back, ${user.name.split(' ')[0]}`} subtitle="Describe an app, watch it build, preview it, then export the source.">
        <Link href="/applications" className={btnPrimary}>New project</Link>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl bg-zinc-900/60 border border-zinc-800 p-4">
            <p className="text-2xl font-bold font-mono">{s.value}</p>
            <p className="text-[11px] text-zinc-400 mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      <Card title="Quick actions">
        <div className="flex flex-wrap gap-2">
          <Link href="/applications" className={btnPrimary}>New project</Link>
          <Link href="/explore" className={btnGhost}>Browse templates</Link>
          <Link href="/security" className={btnGhost}>Create API key</Link>
          <Link href="/help" className={btnGhost}>Get help</Link>
        </div>
      </Card>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title={`Get started (${done}/${checklist.length})`}>
          <ul className="space-y-2">
            {checklist.map((c) => (
              <li key={c.key} className="flex items-start gap-3">
                {c.done ? <Check className="w-4 h-4 mt-0.5 text-emerald-400" aria-label="Done" /> : <Circle className="w-4 h-4 mt-0.5 text-zinc-600" aria-label="To do" />}
                <div>
                  <Link href={c.href} className={`text-xs font-medium hover:underline ${c.done ? 'text-zinc-500 line-through' : 'text-zinc-100'}`}>{c.title}</Link>
                  <p className="text-[11px] text-zinc-500">{c.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card title={`Plan usage: ${plan.name}`} action={<Link href="/billing" className="text-xs text-zinc-400 hover:text-white underline">Manage</Link>}>
          <div className="space-y-4">
            {(Object.keys(METRIC_LABELS) as UsageMetric[]).map((m) => (
              <Meter key={m} label={METRIC_LABELS[m]} used={data.usage[m]} limit={plan.limits[m]} />
            ))}
          </div>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Recent projects" action={<Link href="/projects" className="text-xs text-zinc-400 hover:text-white underline">All projects</Link>}>
          {data.recentProjects.length === 0 ? (
            <p className="text-xs text-zinc-500">No projects yet. Start one from the builder.</p>
          ) : (
            <ul className="divide-y divide-zinc-800">
              {data.recentProjects.map((p) => (
                <li key={p.id} className="py-2 flex items-center justify-between text-xs">
                  <Link href={`/workspace/${p.id}`} className="text-zinc-100 hover:underline">{p.name}</Link>
                  <span className="font-mono text-zinc-500">{p.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent activity">
          {data.recentEvents.length === 0 ? (
            <p className="text-xs text-zinc-500">Nothing yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-800">
              {data.recentEvents.map((e) => (
                <li key={e.id} className="py-2 flex justify-between text-xs">
                  <span>{ACTION_LABELS[e.action] ?? e.action.replace(/_/g, ' ')}</span>
                  <time className="text-zinc-500 font-mono" dateTime={e.createdAt.toISOString()}>{e.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</time>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
