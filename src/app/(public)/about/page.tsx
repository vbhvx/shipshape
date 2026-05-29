import Cta from '../Cta';

export const metadata = { title: 'About | Shipshape' };

const PRINCIPLES = [
  ['Plan before code', 'Every app starts with a plan and a specification, so routes and data come first.'],
  ['Prove it runs', 'Generated apps are built and previewed in an isolated sandbox before you see them.'],
  ['Everything is a version', 'Compare any two versions and restore an old one. Nothing is overwritten.'],
  ['The source is yours', 'Export the project as a zip and leave whenever you like.'],
];

export default function AboutPage() {
  return (
    <>
      <div className="space-y-3 max-w-2xl">
        <h1 className="text-2xl font-bold tracking-tight">About Shipshape</h1>
        <p className="text-sm text-zinc-400">Shipshape turns a written description of an app into a working Next.js project: it plans the app, generates the code, builds it in a sandbox, repairs failures and shows a live preview you can keep changing.</p>
      </div>
      <ul className="grid sm:grid-cols-2 gap-4">
        {PRINCIPLES.map(([t, d]) => (
          <li key={t} className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="text-sm font-bold">{t}</h2>
            <p className="text-xs text-zinc-400 mt-1">{d}</p>
          </li>
        ))}
      </ul>
      <Cta />
    </>
  );
}
