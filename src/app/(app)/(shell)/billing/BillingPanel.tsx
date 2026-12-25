'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, Field, Meter, Notice, btnGhost, btnPrimary, inputClass, postAccount, useAction } from '@/components/flow/ui';
import { formatPrice, METRIC_LABELS, PLAN_ORDER, type Plan, type PlanId, type UsageMetric } from '@/lib/flow/plans';

interface CardRow { id: string; brand: string; last4: string; expMonth: number; expYear: number; isDefault: boolean }
interface InvoiceRow { id: string; number: string; description: string; amountCents: number; status: string; date: string }

export default function BillingPanel(props: {
  plan: PlanId; cancelAtPeriodEnd: boolean; periodEnd: string; usage: Record<UsageMetric, number>;
  plans: Plan[]; cards: CardRow[]; invoices: InvoiceRow[];
}) {
  const router = useRouter();
  const { busy, error, message, run } = useAction();
  const [card, setCard] = useState({ number: '', exp: '' });
  const current = props.plans.find((p) => p.id === props.plan)!;

  const call = (body: Record<string, unknown>, success: string) =>
    run(async () => { await postAccount('/billing', body); router.refresh(); }, success);

  const addCard = () => {
    const [m, y] = card.exp.split('/').map((v) => Number(v.trim()));
    const expYear = y < 100 ? 2000 + y : y;
    call({ action: 'add-card', number: card.number, expMonth: m, expYear }, 'Card added (simulated)').then(() => setCard({ number: '', exp: '' }));
  };

  return (
    <div className="space-y-6">
      {error && <Notice tone="error">{error}</Notice>}
      {message && <Notice tone="success">{message}</Notice>}

      <Card title={`Current plan: ${current.name}`}>
        <p className="text-xs text-zinc-400">
          {formatPrice(current.priceCents)}/month. {props.plan === 'free' ? 'No renewal.' : props.cancelAtPeriodEnd ? `Cancels on ${props.periodEnd}.` : `Renews on ${props.periodEnd}.`}
        </p>
        <div className="space-y-3">
          {(Object.keys(METRIC_LABELS) as UsageMetric[]).map((m) => <Meter key={m} label={METRIC_LABELS[m]} used={props.usage[m]} limit={current.limits[m]} />)}
        </div>
        {props.plan !== 'free' && (
          props.cancelAtPeriodEnd
            ? <button className={btnGhost} disabled={busy} onClick={() => call({ action: 'resume' }, 'Subscription resumed')}>Resume subscription</button>
            : <button className={btnGhost} disabled={busy} onClick={() => call({ action: 'cancel' }, 'Will cancel at period end')}>Cancel at period end</button>
        )}
      </Card>

      <div className="grid md:grid-cols-3 gap-4">
        {PLAN_ORDER.map((id) => {
          const p = props.plans.find((x) => x.id === id)!;
          const idx = PLAN_ORDER.indexOf(id) - PLAN_ORDER.indexOf(props.plan);
          return (
            <div key={id} className={`rounded-2xl border p-5 space-y-3 ${id === props.plan ? 'border-zinc-400 bg-zinc-900' : 'border-zinc-800 bg-zinc-900/60'}`}>
              <h3 className="text-sm font-bold">{p.name} <span className="font-mono text-zinc-400">{formatPrice(p.priceCents)}/mo</span></h3>
              <ul className="text-xs text-zinc-400 space-y-1">
                <li>{p.limits.projects} projects</li><li>{p.limits.builds} builds per month</li><li>{p.limits.ai} AI requests per month</li>
              </ul>
              {id === props.plan
                ? <span className="text-[11px] font-mono text-zinc-500">Current plan</span>
                : <button className={idx > 0 ? btnPrimary : btnGhost} disabled={busy} onClick={() => call({ action: 'change-plan', plan: id }, `Switched to ${p.name}`)}>{idx > 0 ? 'Upgrade' : 'Downgrade'}</button>}
            </div>
          );
        })}
      </div>

      <Card title="Payment cards (simulated)">
        {props.cards.length === 0 && <p className="text-xs text-zinc-500">No cards. A paid plan adds a test card automatically.</p>}
        <ul className="divide-y divide-zinc-800">
          {props.cards.map((c) => (
            <li key={c.id} className="py-2 flex items-center justify-between gap-2 text-xs">
              <span>{c.brand} ending {c.last4} <span className="text-zinc-500 font-mono">{String(c.expMonth).padStart(2, '0')}/{c.expYear}</span>{c.isDefault && <span className="ml-2 text-zinc-400">(default)</span>}</span>
              <span className="flex gap-2">
                {!c.isDefault && <button className={btnGhost} disabled={busy} onClick={() => call({ action: 'default-card', cardId: c.id }, 'Default card updated')}>Make default</button>}
                <button className={btnGhost} disabled={busy} onClick={() => call({ action: 'remove-card', cardId: c.id }, 'Card removed')}>Remove</button>
              </span>
            </li>
          ))}
        </ul>
        <div className="grid sm:grid-cols-3 gap-3 items-end">
          <Field label="Card number" hint="Use 4242 4242 4242 4242. Only the last four digits are kept."><input className={inputClass} value={card.number} onChange={(e) => setCard({ ...card, number: e.target.value })} inputMode="numeric" autoComplete="off" /></Field>
          <Field label="Expiry (MM/YY)"><input className={inputClass} value={card.exp} onChange={(e) => setCard({ ...card, exp: e.target.value })} placeholder="12/30" /></Field>
          <button className={btnPrimary} disabled={busy || !card.number || !card.exp} onClick={addCard}>Add card</button>
        </div>
      </Card>

      <Card title="Invoices (simulated)">
        {props.invoices.length === 0 ? <p className="text-xs text-zinc-500">No invoices yet.</p> : (
          <table className="w-full text-xs">
            <thead className="text-zinc-500 text-left"><tr><th className="py-1">Number</th><th>Date</th><th>Description</th><th className="text-right">Amount</th><th className="text-right">Status</th></tr></thead>
            <tbody className="divide-y divide-zinc-800">
              {props.invoices.map((i) => (
                <tr key={i.id}><td className="py-2 font-mono">{i.number}</td><td>{i.date}</td><td>{i.description}</td><td className="text-right font-mono">${(i.amountCents / 100).toFixed(2)}</td><td className="text-right">{i.status}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
