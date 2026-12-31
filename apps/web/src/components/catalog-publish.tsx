'use client';

import type { Publication } from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import { describeError } from '../lib/errors';
import { onScreens } from '../lib/labels';
import { notifyDone, notifyFailed } from '../lib/notices';
import { PUBLISHED } from './publish-bar';
import { useTenant } from './tenant';

interface Props {
  publication: Publication;
  onDone: () => void;
}

/** Products, prices and promotions are published together, because a menu shows them together. */
export function CatalogPublish({ publication, onDone }: Props) {
  const { tenant, can } = useTenant();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { published, hasChanges } = publication;
  // Nothing was ever filled in.
  if (!published && !hasChanges) return null;

  async function publish() {
    setBusy(true);
    setError(undefined);
    try {
      await callApi('/catalog/publish', 'POST', undefined, tenant.id);
      onDone();
      notifyDone('Producten en acties gepubliceerd', PUBLISHED);
    } catch (cause) {
      const text = describeError(cause);
      setError(text);
      notifyFailed('Niet gepubliceerd', text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="publish" aria-label="Publiceren">
      <p>{onScreens(publication)}</p>
      {error && <p role="alert">{error}</p>}
      {can('content:manage') && (
        <button type="button" disabled={busy || !hasChanges} onClick={() => void publish()}>
          Publiceren
        </button>
      )}
    </section>
  );
}
