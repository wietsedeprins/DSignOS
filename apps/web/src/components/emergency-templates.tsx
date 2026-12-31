'use client';

import {
  type ContentRef,
  layoutSchema,
  type Orientation,
  orientationSchema,
  pageSchema,
} from '@dsignos/contracts';
import { useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { describeError } from '../lib/errors';
import { ORIENTATION_LABELS } from '../lib/labels';
import { orientationOf, toSaveZones } from '../lib/layouts';
import { type Design, TEMPLATES, toDesign } from '../lib/templates';
import { DesignThumbnail } from './layout-canvas';
import { useTenant } from './tenant';
import { notifyFailed } from '../lib/notices';

const layoutPages = pageSchema(layoutSchema);

export interface ReadyMessage {
  name: string;
  content: ContentRef;
}

interface Props {
  chosen: ReadyMessage | undefined;
  onChoose: (message: ReadyMessage) => void;
}

/** Messages that only need screens. The first time, one is made and published as a layout. */
export function EmergencyTemplates({ chosen, onChoose }: Props) {
  const { tenant } = useTenant();
  const [orientation, setOrientation] = useState<Orientation>('landscape');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const messages = TEMPLATES.filter(({ sector }) => sector === 'noodmelding').flatMap((template) =>
    template.sizes
      .filter((size) => orientationOf(size) === orientation)
      .map((size) => ({
        name: template.name,
        // Both can exist, for screens that hang differently.
        layoutName: `Noodmelding: ${template.name} (${ORIENTATION_LABELS[orientation]})`,
        design: toDesign(template, size, null),
      })),
  );

  async function choose(name: string, layoutName: string, design: Design) {
    setBusy(true);
    setError(undefined);
    try {
      const layouts = await fetchAll('/layouts', layoutPages, tenant.id);
      const ready = layouts.find((it) => it.name === layoutName && it.published);
      const id = ready?.id ?? (await make(layoutName, design));
      onChoose({ name, content: { type: 'layout', id } });
    } catch (cause) {
      const text = describeError(cause);
      setError(text);
      notifyFailed('Niet gelukt', text);
    } finally {
      setBusy(false);
    }
  }

  async function make(name: string, { zones, ...design }: Design): Promise<string> {
    const body = { name, ...design, zones: toSaveZones(zones) };
    const { id } = layoutSchema.parse(await callApi('/layouts', 'POST', body, tenant.id));
    await callApi(`/layouts/${id}/publish`, 'POST', undefined, tenant.id);
    return id;
  }

  return (
    <section>
      <div className="heading">
        <h2>Kant-en-klare berichten</h2>
        <label className="inline">
          Schermen hangen
          <select
            value={orientation}
            onChange={({ target }) => setOrientation(orientationSchema.parse(target.value))}
          >
            {orientationSchema.options.map((value) => (
              <option key={value} value={value}>
                {ORIENTATION_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        Kies een bericht en daarna de schermen. Je vindt het ook bij je schermindelingen, waar je de
        tekst kunt aanpassen. Heb je dat gedaan, dan gebruikt DSignOS hier jouw versie.
      </p>
      {error && <p role="alert">{error}</p>}
      <ul className="choices" aria-label="Kant-en-klare berichten">
        {messages.map(({ name, layoutName, design }) => (
          <li key={layoutName}>
            <button
              type="button"
              className="pick"
              disabled={busy}
              onClick={() => void choose(name, layoutName, design)}
            >
              <DesignThumbnail design={design} />
              <strong>{name}</strong>
            </button>
          </li>
        ))}
      </ul>
      {chosen && (
        <p role="status">
          <strong>{chosen.name}</strong> staat klaar. Kies hieronder de schermen en sla op.
        </p>
      )}
    </section>
  );
}
