import Link from 'next/link';
import { loadFlowContext } from '@/lib/flow/context';
import { listApiKeys } from '@/lib/flow/store';
import { isEmailVerified } from '@/components/flow/EmailStatus';
import { Card, PageHeader, btnGhost } from '@/components/flow/ui';
import ApiKeys from './ApiKeys';

export const metadata = { title: 'Security | Shipshape' };

export default async function SecurityPage() {
  const { user } = await loadFlowContext();
  const [keys, verified] = await Promise.all([listApiKeys(user.id), isEmailVerified()]);
  return (
    <>
      <PageHeader title="Security" subtitle="How you sign in, and how programs call Shipshape on your behalf." />
      <Card title="Sign-in, two-factor and sessions">
        <p className="text-xs text-zinc-400">
          Shipshape uses Clerk for identity. Change your password, turn on two-factor authentication (authenticator app, recovery codes),
          manage connected accounts and revoke active sessions in your Clerk account.
        </p>
        <Link href="/security/account" className={btnGhost}>Open sign-in and security</Link>
      </Card>
      <ApiKeys
        emailVerified={verified}
        initial={keys.map((k) => ({
          id: k.id, name: k.name, prefix: k.prefix, revoked: !!k.revokedAt,
          lastUsed: k.lastUsedAt ? k.lastUsedAt.toISOString().slice(0, 10) : null, created: k.createdAt.toISOString().slice(0, 10),
        }))}
      />
    </>
  );
}
