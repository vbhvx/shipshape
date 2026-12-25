import Link from 'next/link';

/** Every public page ends with this sign-up / log-in call to action. */
export default function Cta() {
  return (
    <section className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-8 text-center space-y-3">
      <h2 className="text-lg font-bold">Build your first app today</h2>
      <p className="text-xs text-zinc-400">Free plan, no card needed.</p>
      <div className="flex justify-center gap-2">
        <Link href="/sign-up" className="px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200">Sign up</Link>
        <Link href="/sign-in" className="px-4 py-2 rounded-xl border border-zinc-700 text-xs hover:bg-zinc-900">Log in</Link>
      </div>
    </section>
  );
}
