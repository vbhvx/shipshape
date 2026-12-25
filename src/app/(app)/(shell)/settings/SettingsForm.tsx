'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, Field, Notice, btnPrimary, inputClass, postAccount, useAction } from '@/components/flow/ui';

type Form = {
  name: string; organization: string; role: string; language: string; timezone: string; theme: string;
  notifyProduct: boolean; notifyBuilds: boolean; notifyBilling: boolean;
  workspaceName: string; region: string; environment: string; stack: string; defaultModel: string;
};

export default function SettingsForm({ initial, email }: { initial: Form; email: string }) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const { busy, error, message, run } = useAction();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const select = (k: keyof Form, options: [string, string][]) => (
    <select className={inputClass} value={String(form[k])} onChange={(e) => set(k, e.target.value as never)}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(async () => { await postAccount('', form, 'PATCH'); router.refresh(); }, 'Settings saved');
      }}
    >
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}
      <Card title="Profile">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Name"><input className={inputClass} value={form.name} onChange={(e) => set('name', e.target.value)} required /></Field>
          <Field label="Email" hint="Change it in Security, in your Clerk account."><input className={inputClass} value={email} readOnly /></Field>
          <Field label="Organization"><input className={inputClass} value={form.organization} onChange={(e) => set('organization', e.target.value)} /></Field>
          <Field label="Role"><input className={inputClass} value={form.role} onChange={(e) => set('role', e.target.value)} /></Field>
          <Field label="Language">{select('language', [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['hi', 'Hindi']])}</Field>
          <Field label="Time zone"><input className={inputClass} value={form.timezone} onChange={(e) => set('timezone', e.target.value)} placeholder="UTC" /></Field>
          <Field label="Theme">{select('theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']])}</Field>
        </div>
      </Card>
      <Card title="Notifications">
        {([['notifyProduct', 'Product news'], ['notifyBuilds', 'Finished builds'], ['notifyBilling', 'Billing and invoices']] as const).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={form[k]} onChange={(e) => set(k, e.target.checked)} /> {label}
          </label>
        ))}
      </Card>
      <Card title="Workspace and builder defaults">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Workspace name"><input className={inputClass} value={form.workspaceName} onChange={(e) => set('workspaceName', e.target.value)} /></Field>
          <Field label="Region">{select('region', [['us-east', 'US East'], ['eu-west', 'EU West'], ['ap-south', 'Asia Pacific'], ['other', 'Other']])}</Field>
          <Field label="Environment">{select('environment', [['development', 'Development'], ['staging', 'Staging'], ['production', 'Production']])}</Field>
          <Field label="Preferred stack">{select('stack', [['nextjs', 'Next.js'], ['nextjs-prisma', 'Next.js + Prisma'], ['nextjs-tailwind', 'Next.js + Tailwind']])}</Field>
          <Field label="Build mode">{select('defaultModel', [['default', 'Balanced'], ['fast', 'Fast'], ['thorough', 'Thorough']])}</Field>
        </div>
      </Card>
      <button className={btnPrimary} disabled={busy}>Save settings</button>
    </form>
  );
}
