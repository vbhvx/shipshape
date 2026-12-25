import Link from 'next/link';
import { TEMPLATES, templateHref } from '@/lib/flow/catalog';
import Cta from '../Cta';

export const metadata = { title: 'Explore templates | Shipshape' };

export default function ExplorePage() {
  return (
    <>
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight">Explore templates</h1>
        <p className="text-sm text-zinc-400 max-w-xl">Starting points for common apps. Pick one and Shipshape opens the builder with the prompt filled in; you can edit it before building.</p>
      </div>
      <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {TEMPLATES.map((t) => (
          <li key={t.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-bold">{t.title}</h2>
              <p className="text-xs text-zinc-400 mt-1">{t.summary}</p>
            </div>
            <p className="text-[11px] font-mono text-zinc-500">{t.tags.join(' / ')}</p>
            <Link href={templateHref(t)} className="mt-auto self-start px-3.5 py-1.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200">Use template</Link>
          </li>
        ))}
      </ul>
      <Cta />
    </>
  );
}
