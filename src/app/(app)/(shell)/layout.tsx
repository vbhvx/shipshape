import AppShell from '@/components/flow/AppShell';
import { loadFlowContext } from '@/lib/flow/context';
import { flowStoreAvailable } from '@/lib/flow/store';
import { Notice } from '@/components/flow/ui';

export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  if (!flowStoreAvailable()) {
    return (
      <div className="max-w-xl mx-auto p-8">
        <Notice tone="error">The account area needs DATABASE_URL (Postgres). Configure it and restart.</Notice>
      </div>
    );
  }
  const { user } = await loadFlowContext();
  return <AppShell userId={user.id}>{children}</AppShell>;
}
