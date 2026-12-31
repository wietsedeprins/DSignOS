'use client';

import {
  type Brand,
  canvasSideSchema,
  type Layout,
  layoutSchema,
  pageSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ApiForm } from '../../../../../components/api-form';
import { useBrand } from '../../../../../components/brand';
import { DesignThumbnail } from '../../../../../components/layout-canvas';
import { ProposeLayout } from '../../../../../components/layout-proposal';
import { NumberInput } from '../../../../../components/number-input';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';
import { describeError } from '../../../../../lib/errors';
import { byName } from '../../../../../lib/labels';
import { type Size, SIZES, sizeText, toSaveZones } from '../../../../../lib/layouts';
import {
  type Design,
  SECTOR_LABELS,
  type Sector,
  SECTORS,
  TEMPLATES,
  toDesign,
} from '../../../../../lib/templates';
import { notifyDone, notifyFailed } from '../../../../../lib/notices';

const layoutPages = pageSchema(layoutSchema);
const { minValue: SMALLEST, maxValue: LARGEST } = canvasSideSchema;
const CUSTOM = 'custom';

export default function NewLayoutPage() {
  const { tenant, can } = useTenant();
  const brand = useBrand();
  const layouts = useResource(
    useCallback(() => fetchAll('/layouts', layoutPages, tenant.id), [tenant.id]),
  );
  if (!can('content:manage')) return <p role="alert">Je rol laat dit niet toe.</p>;
  return (
    <>
      <p>
        <Link href={`/klanten/${tenant.id}/schermindelingen`}>Terug naar schermindelingen</Link>
      </p>
      <h1>Schermindeling maken</h1>
      <Loaded resource={brand}>
        {(style) => (
          <Loaded resource={layouts}>
            {(all) => <Start brand={style} own={all.filter(({ isTemplate }) => isTemplate)} />}
          </Loaded>
        )}
      </Loaded>
    </>
  );
}

function Start({ brand, own }: { brand: Brand; own: Layout[] }) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState('0');
  const [custom, setCustom] = useState<Size>({ width: 1920, height: 1080 });
  const [sector, setSector] = useState<Sector | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const open = async (path: string, body: object) => {
    const { id } = layoutSchema.parse(await callApi(path, 'POST', body, tenant.id));
    router.push(`/klanten/${tenant.id}/schermindelingen/${id}`);
  };
  const choose = async (path: string, body: object) => {
    setBusy(true);
    setError(undefined);
    try {
      await open(path, body);
      notifyDone('Schermindeling gemaakt');
    } catch (cause) {
      const text = describeError(cause);
      setError(text);
      notifyFailed('Niet gelukt', text);
      setBusy(false);
    }
  };
  const designs = TEMPLATES.filter((it) => sector === '' || it.sector === sector).flatMap(
    (template) =>
      template.sizes.map((size) => ({ template, design: toDesign(template, size, brand) })),
  );

  return (
    <>
      <div className="narrow">
        <ApiForm
          done="Schermindeling gemaakt"
          submitLabel="Leeg beginnen"
          onSubmit={() =>
            open('/layouts', {
              name: name.trim() || 'Nieuwe schermindeling',
              ...(chosen === CUSTOM ? custom : SIZES[Number(chosen)]?.size),
            })
          }
        >
          <label>
            Naam
            <input
              value={name}
              maxLength={120}
              onChange={({ target }) => setName(target.value)}
              placeholder="Bijvoorbeeld: Menubord aan de toog"
            />
          </label>
          <label>
            Formaat
            <select value={chosen} onChange={({ target }) => setChosen(target.value)}>
              {SIZES.map(({ label, size }, index) => (
                <option key={label} value={index}>
                  {sizeText(size)}
                </option>
              ))}
              <option value={CUSTOM}>eigen formaat</option>
            </select>
            <small>
              In pixels. Dit kun je later niet meer wijzigen. Op een scherm met een andere vorm
              blijven er zwarte balken over.
            </small>
          </label>
          {chosen === CUSTOM && (
            <div className="columns even">
              {(
                [
                  ['width', 'Breedte'],
                  ['height', 'Hoogte'],
                ] as const
              ).map(([side, label]) => (
                <label key={side}>
                  {label}
                  <NumberInput
                    value={custom[side]}
                    min={SMALLEST ?? 1}
                    max={LARGEST ?? Infinity}
                    onChange={(value) => setCustom({ ...custom, [side]: value })}
                  />
                </label>
              ))}
            </div>
          )}
        </ApiForm>
      </div>
      <ProposeLayout
        onUse={({ name: proposed, ...design }) =>
          open('/layouts', toBody(name.trim() || proposed, design))
        }
      />
      <section>
        <div className="heading">
          <h2>Of begin met een sjabloon</h2>
          <label className="inline">
            Soort
            <select
              value={sector}
              onChange={({ target }) => setSector(target.value as Sector | '')}
            >
              <option value="">Alles</option>
              {SECTORS.map((value) => (
                <option key={value} value={value}>
                  {SECTOR_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          Sjablonen nemen de kleuren, lettertypes en het logo van je{' '}
          <Link href={`/klanten/${tenant.id}/huisstijl`}>huisstijl</Link> over. Alles blijft
          aanpasbaar.
          {!can('design:manage') &&
            ' In een eigen sjabloon kan een beheerder delen vergrendeld hebben.'}
        </p>
        {error && <p role="alert">{error}</p>}
        {own.length > 0 && sector === '' && (
          <>
            <h3>Eigen sjablonen</h3>
            <ul className="choices" aria-label="Eigen sjablonen">
              {byName(own, (it) => it.name).map((template) => (
                <li key={template.id}>
                  <button
                    type="button"
                    className="pick"
                    disabled={busy}
                    onClick={() =>
                      void choose(`/layouts/${template.id}/copy`, {
                        name: name.trim() || template.name,
                      })
                    }
                  >
                    <strong>{template.name}</strong>
                    <small>{sizeText(template)}</small>
                  </button>
                </li>
              ))}
            </ul>
            <h3>Sjablonen van DSignOS</h3>
          </>
        )}
        <ul className="choices" aria-label="Sjablonen">
          {designs.map(({ template, design }) => (
            <li key={`${template.id} ${design.width}`}>
              <button
                type="button"
                className="pick"
                disabled={busy}
                onClick={() =>
                  void choose('/layouts', toBody(name.trim() || template.name, design))
                }
              >
                <DesignThumbnail design={design} />
                <strong>{template.name}</strong>
                <small>
                  {SECTOR_LABELS[template.sector]}, {sizeText(design)}
                </small>
                <small>{template.description}</small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

const toBody = (name: string, { zones, ...design }: Design) => ({
  ...{ name, ...design },
  zones: toSaveZones(zones),
});
