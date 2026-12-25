export interface HelpArticle { id: string; title: string; body: string; tags: string[] }

export const HELP_ARTICLES: HelpArticle[] = [
  { id: 'first-app', title: 'Build your first app', tags: ['start', 'projects'], body: 'Open the Builder, describe the app in plain language or pick a template, and start the build. Shipshape plans the app, generates the code, builds it in a sandbox and opens a live preview. Use the chat to request changes; every change is a new version.' },
  { id: 'versions', title: 'Versions and diffs', tags: ['versions'], body: 'Every build and modification creates a version. Open a project, choose Versions, compare any two versions with the diff view, and restore an older one when a change went wrong.' },
  { id: 'export', title: 'Export your source', tags: ['export'], body: 'From a project, choose Export to download the generated source as a zip. The export contains the full Next.js project, ready to run locally with npm install and npm run dev.' },
  { id: 'limits', title: 'Plan limits and usage', tags: ['billing', 'limits'], body: 'Plans differ by usage limits only: active projects, builds per month and AI requests per month. Usage meters are on the dashboard and in Billing. When a limit is reached, new builds are blocked until the next month or an upgrade.' },
  { id: 'billing', title: 'Billing is simulated', tags: ['billing'], body: 'Upgrading, downgrading, cards and invoices are simulated. No money moves and no card number is stored; only the brand and last four digits are kept.' },
  { id: 'api-keys', title: 'Create and use API keys', tags: ['api', 'security'], body: 'In Security, create a key (your email must be verified). Send it as Authorization: Bearer shp_... to the /api/v1 endpoints. The key is shown once; revoke it any time.' },
  { id: '2fa', title: 'Two-factor authentication and password', tags: ['security', 'login'], body: 'Sign-in is handled by Clerk. Open Security, then Sign-in and security, to change your password, add an authenticator app, save recovery codes and review active sessions.' },
  { id: 'forgot', title: 'Forgot your password', tags: ['login'], body: 'On the sign-in page choose the forgot password link. Clerk emails a reset code or link, then you sign in again.' },
  { id: 'deactivate', title: 'Deactivate or delete your account', tags: ['account'], body: 'In Settings, use the typed confirmation to deactivate (data kept, API keys paused, reactivate by signing in) or delete (permanent: account, projects, versions and keys are removed).' },
  { id: 'preview', title: 'Preview does not start', tags: ['preview', 'troubleshooting'], body: 'Check the build diagnostics for errors; Shipshape repairs failed builds up to three times. If the sandbox is busy, stop the preview of another project and try again, or contact support from Messages.' },
];

export function searchArticles(query: string): HelpArticle[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return HELP_ARTICLES;
  return HELP_ARTICLES.filter((a) => {
    const hay = `${a.title} ${a.body} ${a.tags.join(' ')}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}
