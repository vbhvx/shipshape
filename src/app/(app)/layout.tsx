import { redirect } from 'next/navigation';
import { currentPath, loadFlowContext } from '@/lib/flow/context';
import { gateRedirect } from '@/lib/flow/rules';
import { flowStoreAvailable } from '@/lib/flow/store';

/**
 * Gate for every signed-in page (the proxy already sent logged-out visitors to sign-in):
 *  - deactivated account  -> /reactivate
 *  - onboarding unfinished -> /onboarding, for every page
 *  - onboarded user opening /onboarding or /reactivate -> dashboard
 * Without Postgres (local JSON store) there is nowhere to keep the flow state, so the gate steps aside.
 */
export default async function AppGateLayout({ children }: { children: React.ReactNode }) {
  if (!flowStoreAvailable()) return <>{children}</>;

  const path = (await currentPath()).split('?')[0];
  const { profile } = await loadFlowContext();
  const to = gateRedirect({ pathname: path, onboarded: !!profile.onboardedAt, deactivated: !!profile.deactivatedAt });
  if (to) redirect(to);

  return <>{children}</>;
}
