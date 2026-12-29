'use client';

import { fontFamily } from '@dsignos/app-views';
import {
  type Brand,
  type Font,
  MAX_FONTS,
  type Media,
  mediaSchema,
  pageSchema,
  type SaveBrand,
} from '@dsignos/contracts';
import { useCallback, useEffect, useState } from 'react';
import { ApiForm } from '../../../../components/api-form';
import { useBrand } from '../../../../components/brand';
import { ConfirmButton } from '../../../../components/confirm-button';
import { MediaPicker } from '../../../../components/media-picker';
import { MediaThumbnail } from '../../../../components/media-thumbnail';
import { MediaUploader } from '../../../../components/media-uploader';
import { Loaded, useResource } from '../../../../components/resource';
import { FontField } from '../../../../components/style-fields';
import { useTenant } from '../../../../components/tenant';
import { callApi } from '../../../../lib/api';
import { MEDIA_STATUS_LABELS, REJECTION_TEXTS } from '../../../../lib/labels';
import { readableOn } from '../../../../lib/layouts';

const mediaPages = pageSchema(mediaSchema);
const MAX_COLORS = 8;
const CHECKING_POLL_MS = 2_000;

export default function BrandPage() {
  const { can } = useTenant();
  const brand = useBrand();
  const [saved, setSaved] = useState(false);
  return (
    <>
      <h1>Huisstijl</h1>
      <p>
        Nieuwe schermindelingen en sjablonen nemen deze stijl over. Wat je al gemaakt hebt,
        verandert niet mee.
      </p>
      <Loaded resource={brand}>
        {(style) => (
          <>
            <Style
              // Another list of fonts is no reason to forget what was chosen but not saved.
              key={JSON.stringify([
                style.colors,
                style.logo?.id,
                style.headingFont,
                style.bodyFont,
              ])}
              brand={style}
              saved={saved}
              onChange={() => setSaved(false)}
              onSaved={() => {
                setSaved(true);
                brand.reload();
              }}
            />
            {can('design:manage') && <Fonts known={style.fonts.length} onChange={brand.reload} />}
          </>
        )}
      </Loaded>
    </>
  );
}

interface StyleProps {
  brand: Brand;
  /** Whether what is shown was just saved. */
  saved: boolean;
  onChange: () => void;
  onSaved: () => void;
}

function Style({ brand, saved, onChange, onSaved }: StyleProps) {
  const { tenant, can } = useTenant();
  const manages = can('design:manage');
  const [colors, setColors] = useState(brand.colors);
  const [logo, setLogo] = useState<Media | null>(brand.logo);
  const [picking, setPicking] = useState(false);
  const [headingFont, setHeadingFont] = useState<Font>(brand.headingFont);
  const [bodyFont, setBodyFont] = useState<Font>(brand.bodyFont);
  const [first = '#ffffff', second] = colors;

  return (
    <div className="editor">
      <ApiForm
        submitLabel="Huisstijl opslaan"
        hideSubmit={!manages}
        errors={{
          400: 'Kies elke kleur één keer. Misschien is het logo of een lettertype intussen verwijderd.',
        }}
        onSubmit={async () => {
          const body: SaveBrand = { colors, logoId: logo?.id ?? null, headingFont, bodyFont };
          await callApi('/brand', 'PUT', body, tenant.id);
          onSaved();
        }}
      >
        <fieldset disabled={!manages} onChange={onChange}>
          <legend>Kleuren</legend>
          <p>De eerste is je hoofdkleur, de tweede valt op.</p>
          <ul className="palette" aria-label="Kleuren">
            {colors.map((color, index) => (
              <li key={index}>
                <input
                  type="color"
                  aria-label={`Kleur ${index + 1}`}
                  value={color}
                  onChange={({ target }) =>
                    setColors(colors.map((it, at) => (at === index ? target.value : it)))
                  }
                />
                {manages && (
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`Kleur ${index + 1} weghalen`}
                    onClick={() => setColors(colors.filter((_, at) => at !== index))}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
          {manages && (
            <button
              type="button"
              className="secondary"
              disabled={colors.length >= MAX_COLORS}
              onClick={() => setColors([...colors, colors.length === 0 ? '#1f4fd8' : '#ffb627'])}
            >
              Kleur toevoegen
            </button>
          )}
        </fieldset>
        <fieldset disabled={!manages}>
          <legend>Logo</legend>
          {logo ? (
            <span className="logo">
              <MediaThumbnail media={logo} />
            </span>
          ) : (
            <p>Nog geen logo. Een png met een doorzichtige achtergrond werkt het best.</p>
          )}
          {manages && (
            <div className="actions">
              <button type="button" className="secondary" onClick={() => setPicking(!picking)}>
                Logo kiezen uit media
              </button>
              {logo && (
                <button type="button" className="secondary" onClick={() => setLogo(null)}>
                  Logo weghalen
                </button>
              )}
            </div>
          )}
          {picking && (
            <MediaPicker
              imagesOnly
              onPick={(media) => {
                setLogo(media);
                setPicking(false);
              }}
            />
          )}
        </fieldset>
        <fieldset disabled={!manages}>
          <legend>Lettertypes</legend>
          <FontField
            label="Voor titels"
            value={headingFont}
            fonts={brand.fonts}
            onChange={setHeadingFont}
          />
          <FontField
            label="Voor gewone tekst"
            value={bodyFont}
            fonts={brand.fonts}
            onChange={setBodyFont}
          />
        </fieldset>
        {saved && <p role="status">Opgeslagen.</p>}
      </ApiForm>
      <section className="beside" aria-label="Voorbeeld">
        <h2>Voorbeeld</h2>
        <div
          className="style-sample"
          style={{ background: first, color: readableOn(first), fontFamily: fontFamily(bodyFont) }}
        >
          {logo?.thumbnailUrl && (
            // The image is small already, and its signed address is private to this user.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo.thumbnailUrl} alt="Logo" />
          )}
          <strong style={{ fontFamily: fontFamily(headingFont) }}>{tenant.name}</strong>
          <span>Zo ziet gewone tekst eruit.</span>
          {second && (
            <span className="badge" style={{ background: second, color: readableOn(second) }}>
              € 9,95
            </span>
          )}
        </div>
      </section>
    </div>
  );
}

/** `known` is how many of them the rest of the page can use already. */
function Fonts({ known, onChange }: { known: number; onChange: () => void }) {
  const { tenant, support } = useTenant();
  const fonts = useResource(
    useCallback(async () => {
      const answer = await callApi('/media?kind=font&limit=100', 'GET', undefined, tenant.id);
      return mediaPages.parse(answer).items;
    }, [tenant.id]),
    {
      pollMs: (all) =>
        !support && all.some(({ status }) => status === 'processing')
          ? CHECKING_POLL_MS
          : undefined,
    },
  );
  const usable =
    fonts.status === 'ready' ? fonts.data.filter(({ status }) => status === 'ready').length : known;
  useEffect(() => {
    if (usable !== known) onChange();
  }, [usable, known, onChange]);
  return (
    <section>
      <h2>Eigen lettertypes</h2>
      <Loaded resource={fonts}>
        {(all) => (
          <>
            {all.length > 0 && (
              <ul className="items" aria-label="Eigen lettertypes">
                {all.map((font) => (
                  <li key={font.id}>
                    <span
                      className="what"
                      style={font.status === 'ready' ? { fontFamily: fontFamily(font.id) } : {}}
                    >
                      {font.name}
                    </span>
                    {font.status !== 'ready' && (
                      <small className={font.status === 'processing' ? undefined : 'problem'}>
                        {font.rejectionReason
                          ? REJECTION_TEXTS[font.rejectionReason]
                          : MEDIA_STATUS_LABELS[font.status]}
                      </small>
                    )}
                    <ConfirmButton
                      label="Verwijderen"
                      question={`Het lettertype ${font.name} verwijderen?`}
                      confirmLabel="Ja, verwijderen"
                      errors={{
                        409: 'Dit lettertype wordt nog gebruikt in je huisstijl of in een schermindeling.',
                      }}
                      onConfirm={async () => {
                        await callApi(`/media/${font.id}`, 'DELETE', undefined, tenant.id);
                        fonts.reload();
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
            {all.length >= MAX_FONTS ? (
              <p>Je hebt het maximum van {MAX_FONTS} lettertypes.</p>
            ) : (
              <>
                <p>Voeg enkel lettertypes toe waarvan de licentie gebruik op schermen toelaat.</p>
                <MediaUploader kinds={['font']} onUploaded={fonts.reload} />
              </>
            )}
          </>
        )}
      </Loaded>
    </section>
  );
}
