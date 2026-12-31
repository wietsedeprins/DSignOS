'use client';

import { type LayoutProposal, layoutProposalSchema } from '@dsignos/contracts';
import { useState } from 'react';
import { describeError } from '../lib/errors';
import { SIZES, sizeText } from '../lib/layouts';
import { AI_ERRORS, AiNote, useAi } from './ai';
import { ApiForm } from './api-form';
import { LayoutPreview } from './layout-canvas';

/** Lets the AI propose a layout. It is only saved when the user takes it. */
export function ProposeLayout({ onUse }: { onUse: (proposal: LayoutProposal) => Promise<void> }) {
  const ai = useAi();
  const [description, setDescription] = useState('');
  const [size, setSize] = useState('0');
  const [proposal, setProposal] = useState<LayoutProposal>();
  const [waiting, setWaiting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  if (!ai) return null;
  const openPlaces = proposal?.zones.filter(({ content }) => content === null).length ?? 0;
  const use = async (chosen: LayoutProposal) => {
    setSaving(true);
    setError(undefined);
    try {
      await onUse(chosen);
    } catch (cause) {
      setError(describeError(cause));
      setSaving(false);
    }
  };
  return (
    <section>
      <h2>Of beschrijf wat je wilt</h2>
      <div className="narrow">
        <ApiForm
          done={null}
          submitLabel={proposal ? 'Ander voorstel maken' : 'Voorstel maken met AI'}
          errors={AI_ERRORS}
          onSubmit={async () => {
            setWaiting(true);
            try {
              const body = { description, ...SIZES[Number(size)]?.size };
              setProposal(await ai.ask('/ai/layouts', body, layoutProposalSchema));
            } finally {
              setWaiting(false);
            }
          }}
        >
          <label>
            Wat moet er op het scherm komen?
            <textarea
              rows={4}
              value={description}
              minLength={10}
              maxLength={1000}
              required
              placeholder="Bijvoorbeeld: een bord voor de lunch, met links een grote foto en rechts de dagsoep van € 4,50 en het broodje van de week"
              onChange={({ target }) => setDescription(target.value)}
            />
            <small>
              Noem zelf prijzen en uren, want de AI kent die niet. De kleuren, lettertypes en het
              logo komen uit je huisstijl.
            </small>
          </label>
          <label>
            Formaat van het voorstel
            <select value={size} onChange={({ target }) => setSize(target.value)}>
              {SIZES.map(({ label, size }, index) => (
                <option key={label} value={index}>
                  {sizeText(size)}
                </option>
              ))}
            </select>
          </label>
          <AiNote status={ai.status} />
          {waiting && <p role="status">De AI tekent een voorstel. Dat kan een minuut duren…</p>}
        </ApiForm>
      </div>
      {proposal && (
        <div role="group" aria-label="Voorstel van de AI">
          <h3>{proposal.name}</h3>
          <LayoutPreview {...proposal} />
          <p>
            Er is nog niets bewaard. Kijk na of alles klopt, want de AI kan zich vergissen.
            {openPlaces === 1 && ' In het lege vak kies je daarna zelf een foto, video of lijst.'}
            {openPlaces > 1 && ' In de lege vakken kies je daarna zelf foto’s, video’s of lijsten.'}
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="actions">
            <button type="button" disabled={saving || waiting} onClick={() => void use(proposal)}>
              Dit voorstel gebruiken
            </button>
            <button type="button" className="secondary" onClick={() => setProposal(undefined)}>
              Weggooien
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
