import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);

export const THEMES = ['dark', 'light', 'system'] as const;
export const STACKS = ['nextjs', 'nextjs-prisma', 'nextjs-tailwind'] as const;
export const REGIONS = ['us-east', 'eu-west', 'ap-south', 'other'] as const;
export const ENVIRONMENTS = ['development', 'staging', 'production'] as const;
export const MODELS = ['default', 'fast', 'thorough'] as const;

export const SettingsSchema = z
  .object({
    name: text(120).min(1).optional(),
    organization: text(120).optional(),
    role: text(80).optional(),
    language: z.enum(['en', 'es', 'fr', 'de', 'hi']).optional(),
    timezone: text(64).optional(),
    theme: z.enum(THEMES).optional(),
    notifyProduct: z.boolean().optional(),
    notifyBuilds: z.boolean().optional(),
    notifyBilling: z.boolean().optional(),
    workspaceName: text(80).optional(),
    region: z.enum(REGIONS).optional(),
    environment: z.enum(ENVIRONMENTS).optional(),
    stack: z.enum(STACKS).optional(),
    defaultModel: z.enum(MODELS).optional(),
  })
  .strict();

export const OnboardingSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    step: z.number().int().min(1).max(3),
    data: SettingsSchema.extend({ pendingPlan: z.enum(['free', 'builder', 'team']).nullable().optional() }),
  }),
  z.object({ action: z.literal('finish') }),
]);

export const BillingSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('change-plan'), plan: z.enum(['free', 'builder', 'team']) }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('resume') }),
  z.object({
    action: z.literal('add-card'),
    number: z.string().min(12).max(23),
    expMonth: z.number().int(),
    expYear: z.number().int(),
  }),
  z.object({ action: z.literal('remove-card'), cardId: z.string().min(1) }),
  z.object({ action: z.literal('default-card'), cardId: z.string().min(1) }),
]);

export const SupportSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), subject: text(120).min(3), body: text(4000).min(5) }),
  z.object({ action: z.literal('reply'), threadId: z.string().min(1), body: text(4000).min(1) }),
  z.object({ action: z.literal('close'), threadId: z.string().min(1) }),
  z.object({ action: z.literal('reopen'), threadId: z.string().min(1) }),
]);

export const LifecycleSchema = z.object({
  action: z.enum(['deactivate', 'reactivate', 'delete']),
  /** Typed confirmation (the word DELETE or the account email): Clerk accounts may have no password. */
  confirm: z.string().max(320).optional(),
});

export const ApiKeySchema = z.object({ name: text(60).min(1) });
