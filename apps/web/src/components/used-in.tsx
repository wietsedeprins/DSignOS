import type { Usage } from '@dsignos/contracts';
import Link from 'next/link';
import { USAGE_LABELS } from '../lib/labels';
import { useTenant } from './tenant';

const PATHS: Record<Usage['type'], string> = {
  playlist: 'afspeellijsten',
  layout: 'schermindelingen',
  schedule: 'planning',
  default: 'planning/standaard',
  player: 'players',
  campaign: 'reclame',
  brand: 'huisstijl',
  app: 'apps',
  product: 'producten',
  trigger: 'planning/knoppen',
};
/** Pages without a page for each item. */
const SINGLE: Usage['type'][] = ['default', 'brand', 'product', 'trigger'];

/** Says where something is used, because it cannot be deleted before that ends. */
export function UsedIn({ usage }: { usage: Usage[] }) {
  const { tenant } = useTenant();
  if (usage.length === 0) return null;
  return (
    <section>
      <h2>Gebruikt in</h2>
      <ul>
        {usage.map(({ type, id, name }) => (
          <li key={id}>
            <Link
              href={`/klanten/${tenant.id}/${PATHS[type]}${SINGLE.includes(type) ? '' : `/${id}`}`}
            >
              {name ?? (type === 'brand' ? 'Huisstijl' : 'Alle schermen')}
            </Link>{' '}
            ({USAGE_LABELS[type]})
          </li>
        ))}
      </ul>
    </section>
  );
}
