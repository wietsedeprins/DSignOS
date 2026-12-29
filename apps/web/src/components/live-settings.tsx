'use client';

import { isYouTube, mediaSchema, pageSchema, webAddressSchema } from '@dsignos/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../lib/api';
import { addressIn, type SettingsOf } from '../lib/app-forms';
import { Amount, Check, Choice, type Of } from './app-form';
import { MediaPicker } from './media-picker';
import { MoveButtons } from './move-buttons';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const mediaPage = pageSchema(mediaSchema);

function Address({
  label,
  hint,
  value,
  set,
}: {
  label: string;
  hint: string;
  value: string;
  set: Of<'radio'>['set'];
}) {
  return (
    <label>
      {label}
      <input
        value={value}
        placeholder="https://"
        autoComplete="off"
        maxLength={2_000}
        required
        onChange={({ target }) => set({ url: addressIn(target.value) })}
      />
      <small>{hint}</small>
      {isYouTube(value) && (
        <span role="alert">
          YouTube laat niet toe dat je zijn video’s in het openbaar toont. Upload je eigen video bij
          Media.
        </span>
      )}
    </label>
  );
}

function Fit({ value, set }: { value: 'contain' | 'cover'; set: Of<'stream'>['set'] }) {
  return (
    <Choice
      label="Als de verhouding niet past"
      value={value}
      options={[
        ['contain', 'Alles tonen, met lege randen'],
        ['cover', 'Vullen en randen afsnijden'],
      ]}
      onChange={(fit) => set({ fit })}
    />
  );
}

export function WebPageSettings({ settings, set }: Of<'webpage'>) {
  const { url, zoom, top, refreshMinutes } = settings;
  return (
    <>
      <Address
        label="Adres van de pagina"
        hint="Je mag ook de code plakken waarmee een website zich laat insluiten. Neem een pagina zonder wachtwoord: een scherm kan niet aanmelden."
        value={url}
        set={set}
      />
      <Amount
        label="Zoom in procent"
        value={zoom}
        min={25}
        max={400}
        onChange={(value) => set({ zoom: value })}
      />
      <Amount
        label="Pixels bovenaan overslaan"
        value={top}
        min={0}
        max={10_000}
        hint="Bijvoorbeeld om het menu van een website weg te laten."
        onChange={(value) => set({ top: value })}
      />
      <Amount
        label="Opnieuw laden na zoveel minuten"
        value={refreshMinutes}
        min={0}
        max={1_440}
        hint="Als de pagina zolang blijft staan. 0 is nooit."
        onChange={(value) => set({ refreshMinutes: value })}
      />
    </>
  );
}

const SCREEN = { width: 1920, height: 1080 };
const TYPING_PAUSE_MS = 800;

/** The page itself, as small as this box, in the same kind of sandbox as on a player. */
export function WebPagePreview({ settings }: { settings: SettingsOf<'webpage'> }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const valid = webAddressSchema.safeParse(settings.url).data ?? '';
  const [url, setUrl] = useState(valid);
  useEffect(() => {
    const timer = setTimeout(() => setUrl(valid), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [valid]);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const zoom = (settings.zoom || 100) / 100;
  const top = settings.top || 0;
  const scale = (width / SCREEN.width) * zoom;
  return (
    <>
      <div className="screen landscape">
        <div className="web-preview" ref={box}>
          {url && width > 0 && (
            <iframe
              key={url}
              src={url}
              title="Voorbeeld van de webpagina"
              sandbox="allow-scripts allow-same-origin"
              referrerPolicy="no-referrer"
              tabIndex={-1}
              style={{
                width: SCREEN.width / zoom,
                height: SCREEN.height / zoom + top,
                transform: `scale(${scale}) translateY(${-top}px)`,
              }}
            />
          )}
        </div>
      </div>
      <small>
        Blijft dit leeg, dan laat de website niet toe dat ze ergens anders getoond wordt. Aanraken
        en aanmelden kan niet op een scherm. Zorg dat je de pagina mag tonen als ze niet van jou is.
      </small>
    </>
  );
}

export function StreamSettings({ settings: { url, fit, sound }, set }: Of<'stream'>) {
  return (
    <>
      <Address
        label="Adres van de stream"
        hint="Een HLS-adres, dat meestal eindigt op .m3u8. De maker van een stream of je camerasoftware geeft het je."
        value={url}
        set={set}
      />
      <Fit value={fit} set={set} />
      <Check label="Met geluid" value={sound} onChange={(on) => set({ sound: on })} />
      <Rights />
    </>
  );
}

export function CameraSettings({ settings: { device, fit, sound }, set }: Of<'camera'>) {
  return (
    <>
      <label>
        Welke camera
        <input
          value={device}
          maxLength={100}
          onChange={({ target }) => set({ device: target.value })}
        />
        <small>
          Een deel van de naam, als er meer dan één in de player zit. Laat dit anders leeg.
        </small>
      </label>
      <Fit value={fit} set={set} />
      <Check label="Met geluid" value={sound} onChange={(on) => set({ sound: on })} />
      <p>
        Sluit een USB-camera aan op de player, of een decoder via een HDMI-naar-USB-stick. Beelden
        met kopieerbeveiliging blijven zwart. DSignOS neemt niets op en stuurt het beeld nergens
        naartoe, ook niet in een schermafdruk. Zeg het je bezoekers als ze in beeld komen.
      </p>
      <Rights />
    </>
  );
}

export function RadioSettings({ settings: { url }, set }: Of<'radio'>) {
  return (
    <>
      <Address
        label="Adres van de radio"
        hint="Het adres van de stream zelf, en niet dat van de website van de zender."
        value={url}
        set={set}
      />
      <Rights />
    </>
  );
}

export function MusicSettings({ settings: { mediaIds, shuffle }, set }: Of<'music'>) {
  const { tenant } = useTenant();
  const [picked, setPicked] = useState<Record<string, string>>({});
  // Also what was put in the archive, because it plays on.
  const names = useResource(useCallback(() => namesOf(tenant.id), [tenant.id]));
  const change = (ids: string[]) => set({ mediaIds: ids });
  return (
    <>
      <Check
        label="In een willekeurige volgorde"
        value={shuffle}
        onChange={(on) => set({ shuffle: on })}
      />
      <Loaded resource={names}>
        {(known) =>
          mediaIds.length === 0 ? (
            <p>Kies hieronder de nummers.</p>
          ) : (
            <ol className="tracks" aria-label="Nummers">
              {mediaIds.map((id, index) => {
                const name = picked[id] ?? known[id] ?? 'Onbekend bestand';
                return (
                  <li key={id}>
                    <span className="file">{name}</span>
                    <MoveButtons
                      {...{ name, index, count: mediaIds.length }}
                      onMove={(to) => {
                        const next = [...mediaIds];
                        next.splice(to, 0, ...next.splice(index, 1));
                        change(next);
                      }}
                    />
                    <button
                      type="button"
                      className="danger"
                      aria-label={`${name} uit de lijst halen`}
                      onClick={() => change(mediaIds.filter((it) => it !== id))}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ol>
          )
        }
      </Loaded>
      <MediaPicker
        kind="audio"
        onPick={({ id, name }) => {
          if (mediaIds.includes(id)) return;
          setPicked({ ...picked, [id]: name });
          change([...mediaIds, id]);
        }}
      />
      <Rights />
    </>
  );
}

async function namesOf(tenantId: string): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  for (const archived of [false, true]) {
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ kind: 'audio', limit: '100', archived: `${archived}` });
      if (cursor) query.set('cursor', cursor);
      const page = mediaPage.parse(await callApi(`/media?${query}`, 'GET', undefined, tenantId));
      for (const { id, name } of page.items) names[id] = name;
      cursor = page.nextCursor;
    } while (cursor);
  }
  return names;
}

function Rights() {
  return (
    <small>
      Speel je muziek of televisie in je zaak, dan heb je in België meestal een licentie van Unisono
      nodig. Die zit niet in DSignOS.
    </small>
  );
}
