import Cta from '../Cta';

export const metadata = { title: 'Documentation | Shipshape' };

const SECTIONS: { id: string; title: string; body: React.ReactNode }[] = [
  { id: 'quick-start', title: 'Quick start', body: (<ol className="list-decimal pl-5 space-y-1"><li>Sign up and finish the four onboarding steps.</li><li>Open the Builder and describe an app, or start from a template.</li><li>Watch the plan, build and live preview; ask for changes in the chat.</li><li>Open Versions to compare changes, then Export to download the source.</li></ol>) },
  { id: 'configuration', title: 'Configuration', body: (<p>Set <code>DATABASE_URL</code> (Postgres), the Clerk keys and a model key. <code>SANDBOX_PROVIDER</code> selects <code>local-temp</code> or <code>docker</code>. Rate limits are tunable with <code>RATE_LIMIT_*</code> variables. Plan limits live in <code>src/lib/flow/plans.ts</code>.</p>) },
  { id: 'authentication', title: 'Authentication', body: (<p>Sign-up, login, email verification, two-factor authentication, OAuth and password recovery are handled by Clerk. Programs authenticate with an API key: <code>Authorization: Bearer shp_...</code>. Keys are created in Security (verified email required), shown once and stored hashed.</p>) },
  { id: 'api', title: 'API reference', body: (<ul className="space-y-1 font-mono text-[11px]"><li>GET /api/v1/projects</li><li>POST /api/v1/projects</li><li>POST /api/v1/projects/:id/plan</li><li>POST /api/v1/projects/:id/generate</li><li>POST /api/v1/projects/:id/modify</li><li>GET /api/v1/projects/:id/versions</li><li>GET /api/v1/projects/:id/versions/:versionId/diff</li><li>GET /api/v1/projects/:id/export</li><li>GET /api/v1/generation-runs/:runId/events</li></ul>) },
  { id: 'deployment', title: 'Deployment', body: (<p>Shipshape is a Next.js app with a Postgres database. Apply migrations with <code>npm run db:migrate</code>, then <code>npm run build</code> and <code>npm start</code>. A Dockerfile and docker-compose file are included; generated builds need the sandbox image.</p>) },
  { id: 'testing', title: 'Testing', body: (<p>Run <code>npm test</code> for unit tests and <code>npm run typecheck</code> for types. Integration tests need <code>TEST_DATABASE_URL</code> pointing at a throwaway Postgres database.</p>) },
];

export default function DocsPage() {
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">Documentation</h1>
      <div className="grid md:grid-cols-[12rem_1fr] gap-8">
        <nav aria-label="Docs" className="text-xs space-y-1 md:sticky md:top-20 self-start">
          {SECTIONS.map((s) => <a key={s.id} href={`#${s.id}`} className="block px-2 py-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-900">{s.title}</a>)}
        </nav>
        <div className="space-y-8">
          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="space-y-2 text-xs text-zinc-300 [&_code]:font-mono [&_code]:text-zinc-100">
              <h2 className="text-base font-bold text-zinc-100">{s.title}</h2>
              {s.body}
            </section>
          ))}
        </div>
      </div>
      <Cta />
    </>
  );
}
