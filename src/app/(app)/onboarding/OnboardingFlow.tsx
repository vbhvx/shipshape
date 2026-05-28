'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Circle } from 'lucide-react';
import { Card, Field, Notice, btnGhost, btnPrimary, inputClass, postAccount, useAction } from '@/components/flow/ui';
import { isPlanId, PLANS } from '@/lib/flow/plans';
import type { ChecklistItem } from '@/lib/flow/store';

type Form = {
  name: string; organization: string; role: string; stack: string; theme: string;
  notifyProduct: boolean; notifyBuilds: boolean; notifyBilling: boolean;
  workspaceName: string; region: string; environment: string; defaultModel: string;
};

const STEPS = ['Profile', 'Preferences', 'Initial setup', 'Launch checklist'];

export default function OnboardingFlow({ initial, startStep, planParam, checklist }: { initial: Form; startStep: number; planParam: string | null; checklist: ChecklistItem[] }) {
  const router = useRouter();
  const [step, setStep] = useState(Math.max(1, startStep));
  const [form, setForm] = useState<Form>(initial);
  const { busy, error, run } = useAction();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const plan = isPlanId(planParam) ? PLANS[planParam] : null;

  const save = (n: 1 | 2 | 3, data: Record<string, unknown>) =>
    run(async () => {
      await postAccount('/onboarding', { action: 'save', step: n, data });
      setStep(n + 1);
    });

  const finish = () =>
    run(async () => {
      await postAccount('/onboarding', { action: 'finish' });
      router.replace('/dashboard');
      router.refresh();
    });

  return (
    <div className="min-h-screen flex items-center justify-center p-4 text-zinc-100">
      <div className="w-full max-w-lg space-y-4">
        <div>
          <p className="text-[11px] font-mono text-zinc-500">Step {step} of 4</p>
          <h1 className="text-xl font-bold tracking-tight">{STEPS[step - 1]}</h1>
          <ol className="flex gap-1.5 mt-3" aria-label="Progress">
            {STEPS.map((s, i) => (
              <li key={s} className={`h-1 flex-1 rounded-full ${i < step ? 'bg-white' : 'bg-zinc-800'}`} aria-current={i + 1 === step ? 'step' : undefined} title={s} />
            ))}
          </ol>
        </div>
        {error && <Notice tone="error">{error}</Notice>}

        {step === 1 && (
          <Card>
            <Field label="Your name"><input className={inputClass} value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label="Organization"><input className={inputClass} value={form.organization} onChange={(e) => set('organization', e.target.value)} /></Field>
            <Field label="Role"><input className={inputClass} placeholder="Founder, engineer, designer" value={form.role} onChange={(e) => set('role', e.target.value)} /></Field>
            <button className={btnPrimary} disabled={busy || !form.name.trim()} onClick={() => save(1, { name: form.name, organization: form.organization, role: form.role, ...(plan ? { pendingPlan: plan.id } : {}) })}>Continue</button>
            {plan && <p className="text-[11px] text-zinc-500">The {plan.name} plan (simulated) is applied when you finish.</p>}
          </Card>
        )}

        {step === 2 && (
          <Card>
            <Field label="Preferred stack for generated apps">
              <select className={inputClass} value={form.stack} onChange={(e) => set('stack', e.target.value)}>
                <option value="nextjs">Next.js</option>
                <option value="nextjs-prisma">Next.js + Prisma</option>
                <option value="nextjs-tailwind">Next.js + Tailwind</option>
              </select>
            </Field>
            <Field label="Theme">
              <select className={inputClass} value={form.theme} onChange={(e) => set('theme', e.target.value)}>
                <option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option>
              </select>
            </Field>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-zinc-300">Email me about</legend>
              {([['notifyProduct', 'Product news'], ['notifyBuilds', 'Finished builds'], ['notifyBilling', 'Billing and invoices']] as const).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={form[k]} onChange={(e) => set(k, e.target.checked)} /> {label}
                </label>
              ))}
            </fieldset>
            <div className="flex gap-2">
              <button className={btnGhost} onClick={() => setStep(1)}>Back</button>
              <button className={btnPrimary} disabled={busy} onClick={() => save(2, { stack: form.stack, theme: form.theme, notifyProduct: form.notifyProduct, notifyBuilds: form.notifyBuilds, notifyBilling: form.notifyBilling })}>Continue</button>
            </div>
          </Card>
        )}

        {step === 3 && (
          <Card>
            <Field label="Workspace name" hint="Shown on your dashboard and exports."><input className={inputClass} value={form.workspaceName} onChange={(e) => set('workspaceName', e.target.value)} /></Field>
            <Field label="Region">
              <select className={inputClass} value={form.region} onChange={(e) => set('region', e.target.value)}>
                <option value="us-east">US East</option><option value="eu-west">EU West</option><option value="ap-south">Asia Pacific</option><option value="other">Other</option>
              </select>
            </Field>
            <Field label="Environment">
              <select className={inputClass} value={form.environment} onChange={(e) => set('environment', e.target.value)}>
                <option value="development">Development</option><option value="staging">Staging</option><option value="production">Production</option>
              </select>
            </Field>
            <Field label="Default build mode">
              <select className={inputClass} value={form.defaultModel} onChange={(e) => set('defaultModel', e.target.value)}>
                <option value="default">Balanced</option><option value="fast">Fast</option><option value="thorough">Thorough</option>
              </select>
            </Field>
            <div className="flex gap-2">
              <button className={btnGhost} onClick={() => setStep(2)}>Back</button>
              <button className={btnPrimary} disabled={busy || !form.workspaceName.trim()} onClick={() => save(3, { workspaceName: form.workspaceName, region: form.region, environment: form.environment, defaultModel: form.defaultModel })}>Continue</button>
            </div>
          </Card>
        )}

        {step === 4 && (
          <Card>
            <p className="text-xs text-zinc-400">Your launch checklist. It stays on the dashboard until everything is done.</p>
            <ul className="space-y-2">
              {checklist.map((c) => (
                <li key={c.key} className="flex items-start gap-3 text-xs">
                  {c.done || c.key === 'workspace' ? <Check className="w-4 h-4 text-emerald-400" aria-label="Done" /> : <Circle className="w-4 h-4 text-zinc-600" aria-label="To do" />}
                  <span><span className="font-medium text-zinc-100">{c.title}</span><br /><span className="text-zinc-500">{c.description}</span></span>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <button className={btnGhost} onClick={() => setStep(3)}>Back</button>
              <button className={btnPrimary} disabled={busy} onClick={finish}>Finish onboarding</button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
