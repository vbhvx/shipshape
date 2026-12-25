import { loadFlowContext } from '@/lib/flow/context';
import { PageHeader } from '@/components/flow/ui';
import SettingsForm from './SettingsForm';
import DangerZone from './DangerZone';

export const metadata = { title: 'Settings | Shipshape' };

export default async function SettingsPage() {
  const { user, profile } = await loadFlowContext();
  return (
    <>
      <PageHeader title="Account settings" subtitle="Your profile, preferences and workspace. Sign-in details live in Security." />
      <SettingsForm
        email={user.email}
        initial={{
          name: user.name, organization: profile.organization, role: profile.role, language: profile.language, timezone: profile.timezone,
          theme: profile.theme, notifyProduct: profile.notifyProduct, notifyBuilds: profile.notifyBuilds, notifyBilling: profile.notifyBilling,
          workspaceName: profile.workspaceName, region: profile.region || 'us-east', environment: profile.environment || 'development',
          stack: profile.stack, defaultModel: profile.defaultModel || 'default',
        }}
      />
      <DangerZone email={user.email} />
    </>
  );
}
