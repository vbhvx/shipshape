import Link from 'next/link';
import { PLAN_ORDER, PLANS, formatPrice } from '@/lib/flow/plans';
import Cta from '../Cta';

export const metadata = { title: 'Pricing | Shipshape' };

export default function PricingPage() {
  return (
    <>
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight">Pricing</h1>
        <p className="text-sm text-zinc-400 max-w-xl">Every plan has every feature. Plans differ only by how much you can build each month. Billing is simulated in this build: nothing is charged.</p>
      </div>
      <div className="grid md:grid-cols-3 gap-4">
        {PLAN_ORDER.map((id) => {
          const p = PLANS[id];
          return (
            <section key={id} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 flex flex-col gap-4">
              <div>
                <h2 className="text-sm font-bold">{p.name}</h2>
                <p className="text-3xl font-bold font-mono mt-2">{formatPrice(p.priceCents)}<span className="text-xs text-zinc-500 font-sans"> /month</span></p>
                <p className="text-xs text-zinc-400 mt-1">{p.tagline}</p>
              </div>
              <ul className="text-xs text-zinc-300 space-y-1.5">
                <li>{p.limits.projects} active projects</li>
                <li>{p.limits.builds} builds per month</li>
                <li>{p.limits.ai} AI requests per month</li>
                <li>Live preview, versions, diffs and source export</li>
              </ul>
              <Link href={`/sign-up?plan=${id}`} className="mt-auto text-center px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200">
                {id === 'free' ? 'Start free' : `Choose ${p.name}`}
              </Link>
            </section>
          );
        })}
      </div>
      <Cta />
    </>
  );
}
