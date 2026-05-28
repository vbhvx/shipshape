import { prisma } from '@/lib/db/prisma';
import { loadFlowContext } from '@/lib/flow/context';
import { getUsage } from '@/lib/flow/store';
import { PLANS, type PlanId } from '@/lib/flow/plans';
import { PageHeader } from '@/components/flow/ui';
import BillingPanel from './BillingPanel';

export const metadata = { title: 'Billing | Shipshape' };

export default async function BillingPage() {
  const { user, subscription } = await loadFlowContext();
  const [usage, cards, invoices] = await Promise.all([
    getUsage(user.id),
    prisma.paymentCard.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } }),
    prisma.invoice.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 24 }),
  ]);
  return (
    <>
      <PageHeader title="Billing and subscription" subtitle="Simulated billing: nothing is charged and no payment provider is called." />
      <BillingPanel
        plan={subscription.plan as PlanId}
        cancelAtPeriodEnd={subscription.cancelAtPeriodEnd}
        periodEnd={subscription.periodEnd.toISOString().slice(0, 10)}
        usage={usage}
        plans={Object.values(PLANS)}
        cards={cards.map((c) => ({ id: c.id, brand: c.brand, last4: c.last4, expMonth: c.expMonth, expYear: c.expYear, isDefault: c.isDefault }))}
        invoices={invoices.map((i) => ({ id: i.id, number: i.number, description: i.description, amountCents: i.amountCents, status: i.status, date: i.createdAt.toISOString().slice(0, 10) }))}
      />
    </>
  );
}
