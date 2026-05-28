import { loadFlowContext } from '@/lib/flow/context';
import ReactivateForm from './ReactivateForm';

export const metadata = { title: 'Reactivate | Shipshape' };

export default async function ReactivatePage() {
  const { user } = await loadFlowContext();
  return <ReactivateForm email={user.email} />;
}
