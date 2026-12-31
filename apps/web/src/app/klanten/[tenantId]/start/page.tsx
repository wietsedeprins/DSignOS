'use client';

import {
  defaultContentSchema,
  locationSchema,
  pageSchema,
  type Player,
  playerSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { type ReactNode, useCallback, useState } from 'react';
import { ContentPicture, useContentPictures } from '../../../../components/content-picture';
import { LocationForm } from '../../../../components/location-form';
import { Loaded, useResource } from '../../../../components/resource';
import { StartContent } from '../../../../components/start-content';
import { StartScreen, WaitForScreen } from '../../../../components/start-screen';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import { byName } from '../../../../lib/labels';
import { START_PERMISSIONS, startOf, type StartStep } from '../../../../lib/start';

const locationPages = pageSchema(locationSchema);
const playerPages = pageSchema(playerSchema);

const STEPS: StartStep[] = ['place', 'content', 'screen', 'live'];
/** Somebody stands in front of the screen and waits for it. */
const WAITING_POLL_MS = 4_000;

export default function StartPage() {
  const { can } = useTenant();
  if (!START_PERMISSIONS.every(can)) {
    return <p role="alert">Alleen een eigenaar of beheerder kan het eerste scherm instellen.</p>;
  }
  return <Start />;
}

function Start() {
  const { tenant, support } = useTenant();
  const base = `/klanten/${tenant.id}`;
  const known = useResource(
    useCallback(async () => {
      const [locations, defaults, players] = await Promise.all([
        fetchAll('/locations', locationPages, tenant.id),
        callApi('/default-content', 'GET', undefined, tenant.id),
        fetchAll('/players', playerPages, tenant.id),
      ]);
      return {
        locations: byName(locations, ({ name }) => name),
        defaults: defaultContentSchema.parse(defaults),
        players,
      };
    }, [tenant.id]),
    {
      // In support mode every request ends up in the audit log of the customer, so do not repeat it.
      pollMs: (have) => (!support && startOf(have).step === 'live' ? WAITING_POLL_MS : undefined),
    },
  );
  const { reload } = known;
  /** Somebody wants another picture before the screen is there. */
  const [changing, setChanging] = useState(false);
  return (
    <Loaded resource={known}>
      {(have) => {
        const { step, content, screen } = startOf(have);
        if (step === null && screen) return <Works screen={screen} />;
        const now = changing ? 'content' : (step ?? 'live');
        const at = STEPS.indexOf(now);
        const reached = STEPS.indexOf(step ?? 'live');
        const part = (name: StartStep, title: string, done: ReactNode, form: ReactNode) => {
          const index = STEPS.indexOf(name);
          const state = index === at ? 'now' : index < reached ? 'done' : 'later';
          return (
            <li data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
              <div>
                <h2>{title}</h2>
                {state === 'done' && done}
                {state === 'now' && form}
              </div>
            </li>
          );
        };
        return (
          <>
            <h1>Je eerste scherm</h1>
            <p>
              In vier stappen speelt je eerste scherm. Stoppen mag: je gaat later verder waar je
              was.
            </p>
            <ol className="steps">
              {part(
                'place',
                'Je zaak',
                <p>
                  {have.locations.map(({ name }) => name).join(', ')}.{' '}
                  <Link href={`${base}/locaties`}>Locaties bekijken</Link>
                </p>,
                <div className="narrow">
                  <p>Waar komt het scherm te hangen? Alleen een naam is verplicht.</p>
                  <LocationForm
                    defaultTimezone={tenant.defaultTimezone}
                    onSave={async (body) => {
                      await callApi('/locations', 'POST', body, tenant.id);
                      reload();
                    }}
                  />
                </div>,
              )}
              {part(
                'content',
                'Wat er te zien is',
                <p>
                  {content?.name}.{' '}
                  <button type="button" className="link" onClick={() => setChanging(true)}>
                    Iets anders kiezen
                  </button>
                </p>,
                <>
                  <StartContent
                    onDone={() => {
                      setChanging(false);
                      reload();
                    }}
                  />
                  {changing && (
                    <p>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setChanging(false)}
                      >
                        Toch {content?.name} houden
                      </button>
                    </p>
                  )}
                </>,
              )}
              {part(
                'screen',
                'Je scherm koppelen',
                <p>{screen?.name} is gekoppeld.</p>,
                <StartScreen
                  key={screen?.id}
                  screen={screen}
                  locations={have.locations}
                  onChange={reload}
                />,
              )}
              {part(
                'live',
                'Het speelt',
                null,
                screen && <WaitForScreen screen={screen} onCheck={support ? reload : undefined} />,
              )}
            </ol>
          </>
        );
      }}
    </Loaded>
  );
}

/** The end of the start, and what most customers want next. */
function Works({ screen }: { screen: Player }) {
  const { tenant } = useTenant();
  const base = `/klanten/${tenant.id}`;
  const { name, playing } = screen;
  const pictures = useContentPictures([playing]);
  return (
    <>
      <h1>Je eerste scherm werkt</h1>
      <div className="works">
        <ContentPicture picture={playing && pictures.get(playing.id)} />
        <p role="status">
          <strong>{name}</strong> toont {playing?.name ?? 'je inhoud'}. Valt het internet weg, dan
          speelt het gewoon verder.
        </p>
      </div>
      <h2>En nu?</h2>
      <ul className="rows results">
        {[
          ['/huisstijl', 'Kies je kleuren en je logo', 'Wat je daarna ontwerpt, neemt ze over.'],
          ['/schermindelingen/nieuw', 'Maak meer beelden', 'Met een sjabloon, of helemaal zelf.'],
          ['/locaties', 'Vul je openingsuren in', 'De televisie gaat dan vanzelf aan en uit.'],
          ['/planning', 'Plan wat wanneer speelt', 'Bijvoorbeeld ontbijt tot 11 uur, dan lunch.'],
          ['/players/nieuw', 'Voeg nog een scherm toe', 'Je koppelt het op dezelfde manier.'],
          ['/leden', 'Nodig een collega uit', 'Je kiest zelf wat die mag aanpassen.'],
        ].map(([path, label, why]) => (
          <li key={path}>
            <div>
              <Link href={`${base}${path}`}>{label}</Link>
              <small>{why}</small>
            </div>
          </li>
        ))}
      </ul>
      <p>
        <Link href={base} className="button">
          Naar het overzicht
        </Link>
      </p>
    </>
  );
}
