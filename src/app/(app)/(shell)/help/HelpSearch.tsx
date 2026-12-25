'use client';

import { useState } from 'react';
import { HELP_ARTICLES, searchArticles } from '@/lib/flow/help-articles';
import { inputClass } from '@/components/flow/ui';

export default function HelpSearch() {
  const [q, setQ] = useState('');
  const results = q ? searchArticles(q) : HELP_ARTICLES;
  return (
    <div className="space-y-3">
      <input className={inputClass} type="search" placeholder="Search help articles" aria-label="Search help articles" value={q} onChange={(e) => setQ(e.target.value)} />
      {results.length === 0 && <p className="text-xs text-zinc-500">No articles match. Try another word or contact support.</p>}
      {results.map((a) => (
        <details key={a.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-xs">
          <summary className="cursor-pointer font-semibold text-zinc-100">{a.title}</summary>
          <p className="mt-2 text-zinc-400">{a.body}</p>
        </details>
      ))}
    </div>
  );
}
