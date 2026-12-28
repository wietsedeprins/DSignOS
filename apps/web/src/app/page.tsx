import type { Readiness } from '@dsignos/contracts';
import { getPlatformStatus } from '../lib/platform-status';

export const dynamic = 'force-dynamic';

const LABELS: Record<keyof Readiness['checks'], string> = {
  database: 'Database',
  redis: 'Redis',
  storage: 'Mediaopslag',
};

export default async function HomePage() {
  const status = await getPlatformStatus();
  return (
    <main>
      <h1>DSignOS</h1>
      <p>Het dashboard is nog in opbouw. Hieronder zie je of het platform draait.</p>
      <h2>Platformstatus</h2>
      {status ? <Checks checks={status.checks} /> : <p role="alert">De API is niet bereikbaar.</p>}
    </main>
  );
}

function Checks({ checks }: Pick<Readiness, 'checks'>) {
  return (
    <dl>
      {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((name) => (
        <div key={name} style={{ display: 'contents' }}>
          <dt>{LABELS[name]}</dt>
          <dd>{checks[name].status === 'up' ? 'Bereikbaar' : 'Niet bereikbaar'}</dd>
        </div>
      ))}
    </dl>
  );
}
