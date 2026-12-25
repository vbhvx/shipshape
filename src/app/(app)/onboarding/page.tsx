import { loadFlowContext } from '@/lib/flow/context';
import { getChecklist } from '@/lib/flow/store';
import { isEmailVerified } from '@/components/flow/EmailStatus';
import OnboardingFlow from './OnboardingFlow';

export const metadata = { title: 'Set up your account | Shipshape' };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ plan?: string }> }) {
  const { plan } = await searchParams;
  const { user, profile } = await loadFlowContext();
  const checklist = await getChecklist(user.id, await isEmailVerified());
  return (
    <OnboardingFlow
      initial={{
        name: user.name,
        organization: profile.organization,
        role: profile.role,
        stack: profile.stack,
        theme: profile.theme,
        notifyProduct: profile.notifyProduct,
        notifyBuilds: profile.notifyBuilds,
        notifyBilling: profile.notifyBilling,
        workspaceName: profile.workspaceName,
        region: profile.region || 'us-east',
        environment: profile.environment || 'development',
        defaultModel: profile.defaultModel || 'default',
      }}
      startStep={Math.min(profile.onboardingStep, 4)}
      planParam={plan ?? profile.pendingPlan ?? null}
      checklist={checklist}
    />
  );
}
