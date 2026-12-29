'use client';

import { SecondStep } from '../../components/second-step';
import { useSession } from '../../components/session';

export default function AccountPage() {
  const { user } = useSession().me;
  return (
    <div className="narrow">
      <h1>Mijn account</h1>
      <dl>
        <dt>Naam</dt>
        <dd>{user.displayName}</dd>
        <dt>E-mailadres</dt>
        <dd>{user.email}</dd>
      </dl>
      <SecondStep />
    </div>
  );
}
