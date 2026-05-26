import { utf8Bytes } from '@/modules/agents/hash';
import { inputTokenBound, type AgentModelProvider } from '@/modules/agents/model';
import { redactPayload } from '@/modules/agents/redaction';
import {
  ACTION_TYPES,
  DEFAULT_RULES,
  type EndReason,
  type GuildAction,
  type GuildMember,
  type GuildResult,
  type GuildRules,
  type GuildView,
  type MemberTools,
  type Turn,
} from './types';

export class GuildConfigError extends Error {}

const SAFE_PATH = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/;

export function checkWritePath(path: string): string | null {
  if (typeof path !== 'string' || path.length === 0 || path.length > 200) return 'invalid path length';
  if (!SAFE_PATH.test(path) || path.split('/').some((seg) => seg === '..' || seg === '.')) return 'unsafe path';
  return null;
}

class Stop extends Error {
  constructor(
    readonly reason: EndReason,
    readonly detail: string
  ) {
    super(detail);
    this.name = 'GuildStop';
  }
}

/** Members that catch errors must rethrow these: they are the guild's own limit signals. */
export const isGuildStop = (err: unknown): boolean => err instanceof Error && err.name === 'GuildStop';

export interface GuildOptions {
  members: GuildMember[];
  rules: GuildRules;
  model: AgentModelProvider;
  signal?: AbortSignal;
}

export class Guild {
  constructor(private readonly options: GuildOptions) {
    const roles = new Set<string>();
    if (options.members.length === 0) throw new GuildConfigError('A guild needs members');
    for (const m of options.members) {
      if (roles.has(m.role)) throw new GuildConfigError(`Duplicate role ${m.role}`);
      roles.add(m.role);
      for (const a of m.allowed) if (!ACTION_TYPES.includes(a)) throw new GuildConfigError(`Unknown action ${a}`);
    }
    if (!(options.rules.maxTurns >= 1)) throw new GuildConfigError('maxTurns must be at least 1');
    for (const r of options.rules.sequence ?? []) if (!roles.has(r)) throw new GuildConfigError(`Sequence names unknown role ${r}`);
  }

  async run(): Promise<GuildResult> {
    const { members, rules, model } = this.options;
    const R = { ...DEFAULT_RULES, ...rules };
    const files = new Map<string, string>();
    const transcript: Turn[] = [];
    const roleTurns = new Map<string, number>();
    const usage = { modelCalls: 0, tokens: 0 };
    const order = rules.sequence?.length ? rules.sequence : members.map((m) => m.role);
    const byRole = new Map(members.map((m) => [m.role, m]));
    const seen = new Set<string>();
    let version = 0;
    let approvedVersion = -1;
    let violations = 0;
    let stalled = 0;
    let cursor = 0;
    let override: string | null = null;
    let summary: string | null = null;
    const signal = this.options.signal ?? new AbortController().signal;
    const roleLimit = (role: string): number | null => {
      const l = rules.maxTurnsPerRole;
      if (l === undefined) return null;
      return typeof l === 'number' ? l : (l[role] ?? null);
    };

    const tools = (role: string): MemberTools => ({
      signal,
      model: async (req) => {
        if (signal.aborted) throw new Stop('aborted', 'aborted');
        const maxOut = req.maxOutputTokens ?? 1024;
        const bound = inputTokenBound({ ...req, maxOutputTokens: maxOut }) + maxOut;
        if (usage.modelCalls + 1 > R.maxModelCalls || usage.tokens + bound > R.maxTokens) {
          throw new Stop('budget', `model budget would be exceeded by ${role}`);
        }
        usage.modelCalls++;
        usage.tokens += bound;
        const res = await model.generate({ ...req, maxOutputTokens: maxOut }, signal);
        usage.tokens -= bound - Math.min(bound, res.usage.inputTokens + res.usage.outputTokens);
        return res;
      },
    });

    const filesRecord = () => Object.fromEntries(files);
    const finish = (reason: EndReason, detail: string | null): GuildResult => ({
      reason,
      detail,
      turns: transcript.length,
      transcript,
      files: filesRecord(),
      summary,
      approved: approvedVersion === version && version > 0,
      usage: { ...usage },
    });

    try {
      for (;;) {
        if (signal.aborted) throw new Stop('aborted', 'aborted');
        if (transcript.length >= rules.maxTurns) throw new Stop('max_turns', `reached ${rules.maxTurns} turns`);
        let role: string;
        if (override && byRole.has(override)) {
          role = override; // a handoff does not advance the base rotation
        } else {
          role = order[cursor % order.length];
          cursor++;
        }
        override = null;
        const member = byRole.get(role)!;
        const limit = roleLimit(role);
        const used = roleTurns.get(role) ?? 0;
        if (limit !== null && used >= limit) throw new Stop('role_turn_limit', `${role} used its ${limit} turns`);
        roleTurns.set(role, used + 1);

        const view: GuildView = {
          role,
          turn: transcript.length + 1,
          transcript: structuredClone(transcript),
          files: [...files].map(([path, c]) => ({ path, bytes: utf8Bytes(c) })),
          read: (p) => files.get(p),
          workspaceVersion: version,
          remaining: {
            turns: rules.maxTurns - transcript.length,
            roleTurns: limit === null ? null : limit - used,
            modelCalls: R.maxModelCalls - usage.modelCalls,
            tokens: R.maxTokens - usage.tokens,
          },
        };
        let action: GuildAction;
        try {
          action = await member.act(view, tools(role));
        } catch (err) {
          if (err instanceof Stop) throw err;
          throw new Stop('member_error', `${role}: ${(err as Error).message}`);
        }
        if (signal.aborted) throw new Stop('aborted', 'aborted');

        const refusal = this.validate(member, action, files, version, approvedVersion, R, rules);
        const turn: Turn = { n: transcript.length + 1, role, action: redactPayload(action), status: refusal ? 'refused' : 'accepted' };
        if (refusal) turn.refusal = refusal;
        transcript.push(turn);

        let progress = false;
        if (refusal) {
          violations++;
          if (violations >= R.maxViolations) throw new Stop('violations', `${violations} refused actions`);
        } else {
          switch (action.type) {
            case 'write':
              if (files.get(action.path) !== action.content) {
                files.set(action.path, action.content);
                version++;
                progress = true;
              }
              if (action.to && byRole.has(action.to)) override = action.to;
              break;
            case 'approve':
              approvedVersion = version;
              progress = true;
              break;
            case 'request_changes':
              approvedVersion = -1;
              progress = true;
              break;
            case 'say': {
              const key = `${role}:${action.content}`;
              if (!seen.has(key)) progress = true;
              seen.add(key);
              if (action.to && byRole.has(action.to)) override = action.to;
              break;
            }
            case 'finish':
              summary = action.summary;
              break;
          }
        }
        stalled = progress ? 0 : stalled + 1;

        if (!refusal && action.type === 'approve' && (rules.endOnApprove ?? true)) return finish('approved', null);
        if (!refusal && action.type === 'finish') return finish('finished', null);
        const custom = rules.until?.(transcript, filesRecord());
        if (custom) throw new Stop('custom', custom);
        if (stalled > R.maxStalledTurns) throw new Stop('stalled', `${stalled} turns without progress`);
      }
    } catch (err) {
      if (err instanceof Stop) return finish(err.reason, err.detail);
      throw err;
    }
  }

  private validate(
    member: GuildMember,
    action: GuildAction,
    files: Map<string, string>,
    version: number,
    approvedVersion: number,
    R: Required<Pick<GuildRules, 'maxViolations' | 'maxStalledTurns' | 'maxModelCalls' | 'maxTokens' | 'maxFiles' | 'maxFileBytes'>>,
    rules: GuildRules
  ): string | null {
    if (!action || typeof action !== 'object' || !ACTION_TYPES.includes((action as GuildAction).type)) return 'malformed action';
    if (!member.allowed.includes(action.type)) return `role ${member.role} may not ${action.type}`;
    switch (action.type) {
      case 'say':
        return typeof action.content === 'string' && action.content.length > 0 && action.content.length <= 20_000 ? null : 'invalid message';
      case 'write': {
        const bad = checkWritePath(action.path);
        if (bad) return bad;
        if (typeof action.content !== 'string' || utf8Bytes(action.content) > R.maxFileBytes) return 'file too large';
        if (!files.has(action.path) && files.size >= R.maxFiles) return 'too many files';
        return null;
      }
      case 'approve':
        return files.size === 0 ? 'nothing to approve' : null;
      case 'request_changes':
        return typeof action.notes === 'string' && action.notes.length > 0 ? null : 'invalid notes';
      case 'finish':
        if (rules.requireApproval && approvedVersion !== version) return 'finish requires approval of the current workspace';
        return typeof action.summary === 'string' ? null : 'invalid summary';
    }
  }
}
