'use client';

import {
  type ContentRef,
  type Player,
  PINS,
  type SaveTrigger,
  type ScreenGroup,
  type Target,
  type Trigger,
  type TriggerInput,
  triggerInputSchema,
} from '@dsignos/contracts';
import { useState } from 'react';
import { inputText } from '../lib/labels';
import { ApiForm } from './api-form';
import { type Choice, ContentSelect } from './content-select';
import { NumberInput } from './number-input';
import { Targets } from './targets';
import { InputProblem } from '../lib/errors';

export interface TriggerOptions {
  contents: Choice[];
  players: Player[];
  groups: ScreenGroup[];
}

interface Props {
  /** The one to change, or nothing for a new one. */
  trigger?: Trigger;
  options: TriggerOptions;
  onSave: (body: SaveTrigger) => Promise<void>;
}

export function TriggerForm({ trigger, options, onSave }: Props) {
  const { contents, players, groups } = options;
  const [name, setName] = useState(trigger?.name ?? '');
  const [kind, setKind] = useState<TriggerInput['type']>(trigger?.input.type ?? 'key');
  const [input, setInput] = useState<TriggerInput | null>(trigger?.input ?? null);
  const [content, setContent] = useState<ContentRef | null>(trigger?.content ?? null);
  const [seconds, setSeconds] = useState(trigger?.seconds ?? 20);
  const [enabled, setEnabled] = useState(trigger?.enabled ?? true);
  const [targets, setTargets] = useState<Target[]>(
    trigger?.targets.map(({ type, id }) => ({ type, id })) ?? [],
  );
  return (
    <ApiForm
      done={trigger ? 'Knop of sensor opgeslagen' : 'Knop of sensor toegevoegd'}
      about={name}
      submitLabel={trigger ? 'Wijzigingen opslaan' : 'Toevoegen'}
      errors={{
        400: 'Een gekozen scherm of afspeellijst bestaat niet meer. Laad de pagina opnieuw.',
        409: 'Publiceer deze inhoud eerst. Lukt het dan nog niet, dan zijn er te veel knoppen.',
      }}
      onSubmit={async () => {
        if (!input) throw new InputProblem('Druk eerst op de knop in het veld Toets.', 'key');
        if (!content) return false;
        if (targets.length === 0)
          throw new InputProblem('Kies minstens één scherm of schermgroep.', 'screens');
        await onSave({
          ...{ name, input, seconds, enabled, targets },
          content: { type: content.type, id: content.id },
        });
      }}
    >
      <label>
        Naam
        <input
          value={name}
          maxLength={120}
          placeholder="Bijvoorbeeld: knop aan de toog"
          required
          onChange={({ target }) => setName(target.value)}
        />
      </label>
      <label>
        Hoe is de knop of sensor aangesloten
        <select
          value={kind}
          onChange={({ target }) => {
            const next = target.value as TriggerInput['type'];
            setKind(next);
            setInput(next === 'pin' ? { type: 'pin', pin: 17 } : null);
          }}
        >
          <option value="key">Via USB of bluetooth, als een toetsenbord</option>
          <option value="pin">Op de pinnen van de Raspberry Pi</option>
        </select>
      </label>
      {kind === 'key' ? (
        <KeyField input={input} onChange={setInput} />
      ) : (
        <label>
          Pin
          <select
            value={input?.type === 'pin' ? input.pin : ''}
            onChange={({ target }) => setInput({ type: 'pin', pin: Number(target.value) })}
          >
            {PINS.map((pin) => (
              <option key={pin} value={pin}>
                GPIO {pin}
              </option>
            ))}
          </select>
          <small>
            Geef deze pin ook op bij de installatie van de player. De installatiegids legt uit hoe.
          </small>
        </label>
      )}
      <label>
        Wat moet er verschijnen
        <ContentSelect
          choices={contents}
          value={content}
          none="Kies een afspeellijst of schermindeling"
          required
          onChange={setContent}
        />
      </label>
      {content?.type === 'playlist' ? (
        <p>De afspeellijst speelt één keer helemaal af.</p>
      ) : (
        <label>
          Hoeveel seconden
          <NumberInput min={5} max={3_600} value={seconds} onChange={setSeconds} />
          <small>
            Geteld vanaf het laatste signaal of de laatste aanraking. Zolang een sensor iets blijft
            merken, blijft het staan.
          </small>
        </label>
      )}
      <fieldset data-field="screens">
        <legend>Op welke schermen</legend>
        <Targets players={players} groups={groups} value={targets} onChange={setTargets} />
        <small>
          Alleen de player waar de knop of sensor aan hangt, reageert. Schermen van een videomuur
          reageren nooit.
        </small>
      </fieldset>
      {trigger && (
        <label className="check">
          <input
            type="checkbox"
            checked={enabled}
            onChange={({ target }) => setEnabled(target.checked)}
          />
          Ingeschakeld
        </label>
      )}
    </ApiForm>
  );
}

interface KeyProps {
  input: TriggerInput | null;
  onChange: (input: TriggerInput) => void;
}

/** Listens to a key instead of asking for its name, because a button does not say what it sends. */
function KeyField({ input, onChange }: KeyProps) {
  return (
    <label>
      Toets
      <input
        readOnly
        data-field="key"
        value={input ? inputText(input) : ''}
        placeholder="Klik hier en druk op de knop"
        onKeyDown={(event) => {
          // Tab must keep working, or somebody without a mouse cannot leave this field.
          if (event.key === 'Tab') return;
          event.preventDefault();
          const { data } = triggerInputSchema.safeParse({ type: 'key', code: event.code });
          if (data) onChange(data);
        }}
      />
      <small>
        Steek de knop even in deze computer, klik in dit veld en druk erop. Daarna sluit je hem aan
        op de player.
      </small>
    </label>
  );
}
