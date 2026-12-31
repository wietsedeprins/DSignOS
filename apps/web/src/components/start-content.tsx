'use client';

import {
  type Brand,
  type Layout,
  layoutSchema,
  type Media,
  type Orientation,
  type SaveDefaultContent,
} from '@dsignos/contracts';
import { useRef, useState } from 'react';
import { callApi } from '../lib/api';
import { toSaveZones } from '../lib/layouts';
import { fillIn, needsPhoto, startDesigns, type StartDesign, textsIn } from '../lib/start-designs';
import { ApiForm } from './api-form';
import { useBrand } from './brand';
import { DesignThumbnail, LayoutPreview } from './layout-canvas';
import { PhotoField } from './photo-field';
import { Loaded } from './resource';
import { useTenant } from './tenant';

/** Makes something to show, and lets every screen show it when nothing is planned. */
export function StartContent({ onDone }: { onDone: () => void }) {
  const brand = useBrand();
  return <Loaded resource={brand}>{(style) => <Choose brand={style} onDone={onDone} />}</Loaded>;
}

function Choose({ brand, onDone }: { brand: Brand; onDone: () => void }) {
  const [hangs, setHangs] = useState<Orientation>('landscape');
  const [chosen, setChosen] = useState<StartDesign>();
  if (chosen) {
    return <Fill chosen={chosen} onBack={() => setChosen(undefined)} onDone={onDone} />;
  }
  return (
    <>
      <p>Kies een ontwerp. Hierna vul je je eigen tekst in, en later kun je alles nog aanpassen.</p>
      <fieldset className="checks">
        <legend>Hoe hangt het scherm?</legend>
        {(
          [
            ['landscape', 'Liggend'],
            ['portrait', 'Staand'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="check">
            <input
              type="radio"
              name="hangs"
              checked={hangs === value}
              onChange={() => setHangs(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <ul className="choices" aria-label="Ontwerpen">
        {startDesigns(hangs, brand).map((it) => (
          <li key={it.id}>
            <button type="button" className="pick" onClick={() => setChosen(it)}>
              <DesignThumbnail design={it.design} />
              <strong>{it.name}</strong>
              <small>{it.description}</small>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Fill({
  chosen: { name, design },
  onBack,
  onDone,
}: {
  chosen: StartDesign;
  onBack: () => void;
  onDone: () => void;
}) {
  const { tenant } = useTenant();
  const [texts, setTexts] = useState<Record<number, string>>({});
  const [photo, setPhoto] = useState<Media | null>(null);
  /** When a later step fails, the next attempt goes on with the same layout. */
  const made = useRef<string>(undefined);
  const asksPhoto = needsPhoto(design);
  const filled = fillIn(design, { texts, photo });

  async function show() {
    // The Enter key works without the button too.
    if (needsPhoto(filled)) return;
    const { zones, background, width, height } = filled;
    const look = { name, background, zones: toSaveZones(zones) };
    const send = (path: string, method: string, body?: object) =>
      callApi(path, method, body, tenant.id);
    if (made.current) await send(`/layouts/${made.current}`, 'PATCH', look);
    else {
      const layout: Layout = layoutSchema.parse(
        await send('/layouts', 'POST', { ...look, width, height }),
      );
      made.current = layout.id;
    }
    await send(`/layouts/${made.current}/publish`, 'POST');
    const everywhere: SaveDefaultContent = {
      scope: { type: 'tenant' },
      content: { type: 'layout', id: made.current },
    };
    await send('/default-content', 'PUT', everywhere);
    onDone();
  }

  return (
    <div className="editor">
      <ApiForm
        done="Ontwerp opgeslagen"
        submitLabel="Dit tonen op mijn schermen"
        hideSubmit={asksPhoto && !photo}
        onSubmit={show}
      >
        {asksPhoto && <PhotoField value={photo} onChange={setPhoto} />}
        {textsIn(design).map(({ at, name: label, text }) => {
          const field = {
            value: texts[at] ?? text,
            maxLength: 1000,
            onChange: ({ target }: { target: { value: string } }) =>
              setTexts({ ...texts, [at]: target.value }),
          };
          return (
            <label key={at}>
              {label}
              {text.includes('\n') ? (
                <textarea rows={text.split('\n').length} {...field} />
              ) : (
                <input {...field} />
              )}
            </label>
          );
        })}
        {asksPhoto && !photo && <p>Kies eerst een foto of video.</p>}
      </ApiForm>
      <div className="beside">
        <LayoutPreview {...filled} />
        <button type="button" className="secondary" onClick={onBack}>
          Ander ontwerp kiezen
        </button>
      </div>
    </div>
  );
}
