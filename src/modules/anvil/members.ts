import { z } from 'zod';
import { isGuildStop, type GuildAction, type GuildMember, type GuildView } from '@/modules/guild';
import type { Plan } from './templates';
import { validateApp } from './validate';

const PlanSchema = z.object({
  title: z.string().min(1).max(120),
  requirements: z.string().max(4000),
  features: z.array(z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), description: z.string().max(300) })).min(1).max(8),
  files: z.array(z.string().max(100)).max(12),
});
const BuildSchema = z.object({ files: z.array(z.object({ path: z.string(), content: z.string() })).min(1).max(12) });
const ReviewSchema = z.object({ verdict: z.enum(['approve', 'changes']), notes: z.string().max(2000).default('') });

const PLAN_PREFIX = 'PLAN: ';

/** Models sometimes wrap JSON in prose or fences; take the outermost braces. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in model output');
  return JSON.parse(text.slice(start, end + 1));
}

export function latestPlan(view: GuildView): Plan | null {
  for (let i = view.transcript.length - 1; i >= 0; i--) {
    const t = view.transcript[i];
    if (t.role === 'planner' && t.status === 'accepted' && t.action.type === 'say' && t.action.content.startsWith(PLAN_PREFIX)) {
      const parsed = PlanSchema.safeParse(safeParse(t.action.content.slice(PLAN_PREFIX.length)));
      if (parsed.success) return parsed.data;
    }
  }
  return null;
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function lastIndex(view: GuildView, pred: (t: GuildView['transcript'][number]) => boolean): number {
  for (let i = view.transcript.length - 1; i >= 0; i--) if (pred(view.transcript[i])) return i;
  return -1;
}

const lastChangeRequest = (view: GuildView) => {
  const i = lastIndex(view, (t) => t.status === 'accepted' && t.action.type === 'request_changes');
  const a = i >= 0 ? view.transcript[i].action : null;
  return { index: i, notes: a && a.type === 'request_changes' ? a.notes : '' };
};

export function createPlanner(requirements: string): GuildMember {
  return {
    role: 'planner',
    allowed: ['say'],
    async act(view, tools): Promise<GuildAction> {
      if (!latestPlan(view)) {
        try {
          const res = await tools.model({
            purpose: 'plan',
            maxOutputTokens: 1500,
            prompt:
              'Plan a small static web app for these requirements. Reply with JSON: {"title": string, "requirements": string, "features": [{"id": kebab-case string, "description": string}], "files": [paths]}. Use at most 6 features. Requirements:\n' +
              requirements,
            context: { requirements },
          });
          const plan = PlanSchema.parse(extractJson(res.text));
          return { type: 'say', content: PLAN_PREFIX + JSON.stringify(plan) };
        } catch (err) {
          if (isGuildStop(err)) throw err;
          return { type: 'say', content: `The plan could not be produced (${(err as Error).message.slice(0, 120)}); trying again.` };
        }
      }
      const { notes } = lastChangeRequest(view);
      return { type: 'say', content: `Revision ${view.turn}: builder, address the review notes: ${notes || 'none recorded'}` };
    },
  };
}

export function createBuilder(): GuildMember {
  let queue: Array<{ path: string; content: string }> = [];
  return {
    role: 'builder',
    allowed: ['say', 'write'],
    async act(view, tools): Promise<GuildAction> {
      const next = (): GuildAction => {
        const f = queue.shift()!;
        return { type: 'write', path: f.path, content: f.content, to: queue.length ? 'builder' : undefined };
      };
      if (queue.length) return next();
      const plan = latestPlan(view);
      if (!plan) return { type: 'say', content: 'Waiting for a plan.' };
      const lastWrite = lastIndex(view, (t) => t.role === 'builder' && t.status === 'accepted' && t.action.type === 'write');
      const change = lastChangeRequest(view);
      const needsBuild = lastWrite < 0 || change.index > lastWrite;
      if (!needsBuild) return { type: 'say', content: 'Nothing to change since the last build.' };
      try {
        const res = await tools.model({
          purpose: 'build',
          maxOutputTokens: 8000,
          prompt:
            'Build the app as static files (index.html, styles.css, app.js, README.md). No external URLs, no inline scripts, no eval. Mark each planned feature with a data-feature attribute equal to its id. Reply with JSON: {"files":[{"path":string,"content":string}]}.\nPlan:\n' +
            JSON.stringify(plan) +
            (change.notes ? `\nFix these review notes:\n${change.notes}` : ''),
          context: { plan, feedback: change.notes || undefined },
        });
        queue = BuildSchema.parse(extractJson(res.text)).files;
        return next();
      } catch (err) {
        if (isGuildStop(err)) throw err;
        return { type: 'say', content: `The build output could not be used (${(err as Error).message.slice(0, 120)}).` };
      }
    },
  };
}

export function createReviewer(): GuildMember {
  return {
    role: 'reviewer',
    allowed: ['say', 'approve', 'request_changes'],
    async act(view, tools): Promise<GuildAction> {
      const plan = latestPlan(view);
      if (!plan || view.files.length === 0) return { type: 'say', content: 'Nothing to review yet.' };
      const files = Object.fromEntries(view.files.map((f) => [f.path, view.read(f.path) ?? '']));
      const findings = validateApp(files, plan);
      let verdict: z.infer<typeof ReviewSchema> | null = null;
      try {
        const res = await tools.model({
          purpose: 'review',
          maxOutputTokens: 1500,
          prompt:
            'Review the generated app against the plan. Reply with JSON: {"verdict":"approve"|"changes","notes":string}.\nPlan:\n' +
            JSON.stringify(plan) +
            '\nAutomated findings:\n' +
            JSON.stringify(findings) +
            '\nFiles:\n' +
            JSON.stringify(Object.fromEntries(Object.entries(files).map(([p, c]) => [p, c.slice(0, 6000)]))),
          context: { plan, files, findings },
        });
        verdict = ReviewSchema.parse(extractJson(res.text));
      } catch (err) {
        if (isGuildStop(err)) throw err;
      }
      // Static findings always win: the model cannot approve past them.
      if (findings.length) return { type: 'request_changes', notes: [...findings, verdict?.verdict === 'changes' ? verdict.notes : ''].filter(Boolean).join('; ') };
      if (!verdict) return { type: 'say', content: 'The review verdict could not be read; reviewing again.' };
      return verdict.verdict === 'approve' ? { type: 'approve', note: verdict.notes } : { type: 'request_changes', notes: verdict.notes || 'The reviewer asked for changes.' };
    },
  };
}
