'use client';

import type {
  Moment,
  MomentAction,
  Player,
  SaveMoment,
  ScreenGroup,
  Target,
  When,
} from '@dsignos/contracts';
import { useState } from 'react';
import { ApiForm } from './api-form';
import { ALWAYS, HoursFields, hoursProblem } from './hours-fields';
import { Targets } from './targets';
import { InputProblem } from '../lib/errors';

export interface MomentOptions {
  players: Player[];
  groups: ScreenGroup[];
}

interface Props {
  /** The one to change, or nothing for a new one. */
  moment?: Moment;
  options: MomentOptions;
  onSave: (body: SaveMoment) => Promise<void>;
}

const EVENING: When = { ...ALWAYS, startTime: '20:00', endTime: '23:00' };

export function MomentForm({ moment, options, onSave }: Props) {
  const [name, setName] = useState(moment?.name ?? '');
  const [action, setAction] = useState<MomentAction>(
    moment?.action ?? { type: 'volume', volume: 60 },
  );
  const [when, setWhen] = useState<When>(moment?.when ?? EVENING);
  const [enabled, setEnabled] = useState(moment?.enabled ?? true);
  const [targets, setTargets] = useState<Target[]>(
    moment?.targets.map(({ type, id }) => ({ type, id })) ?? [],
  );
  return (
    <ApiForm
      done={moment ? 'Moment opgeslagen' : 'Moment toegevoegd'}
      about={name}
      submitLabel={moment ? 'Wijzigingen opslaan' : 'Toevoegen'}
      errors={{
        400: 'Een gekozen scherm bestaat niet meer. Laad de pagina opnieuw.',
        409: 'Er zijn te veel momenten. Verwijder er eerst een paar.',
      }}
      onSubmit={async () => {
        const wrong = hoursProblem(when);
        if (wrong) throw new InputProblem(wrong, 'when');
        if (targets.length === 0) {
          throw new InputProblem('Kies minstens één scherm of schermgroep.', 'screens');
        }
        await onSave({ name, action, when, enabled, targets });
      }}
    >
      <label>
        Naam
        <input
          value={name}
          maxLength={120}
          placeholder="Bijvoorbeeld: match van de Rode Duivels"
          required
          onChange={({ target }) => setName(target.value)}
        />
      </label>
      <label>
        Wat moet er gebeuren
        <select
          value={action.type}
          onChange={({ target }) =>
            setAction(
              target.value === 'input'
                ? { type: 'input', hdmi: 1 }
                : { type: 'volume', volume: 60 },
            )
          }
        >
          <option value="volume">Een ander volume</option>
          <option value="input">De tv toont een ander toestel, zoals de decoder</option>
        </select>
      </label>
      {action.type === 'volume' ? (
        <label>
          Volume: {action.volume}%
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={action.volume}
            onChange={({ target }) => setAction({ type: 'volume', volume: Number(target.value) })}
          />
          <small>Dit is het volume van de player, niet dat van de televisie.</small>
        </label>
      ) : (
        <label>
          Op welke HDMI-ingang van de tv zit dat toestel
          <select
            value={action.hdmi}
            onChange={({ target }) => setAction({ type: 'input', hdmi: Number(target.value) })}
          >
            {[1, 2, 3, 4].map((hdmi) => (
              <option key={hdmi} value={hdmi}>
                HDMI {hdmi}
              </option>
            ))}
          </select>
          <small>
            De tv blijft dan aan, ook na sluitingstijd. Ondertussen speelt de player niets af, ook
            geen reclame. Niet elke tv luistert hiernaar, dus probeer het vooraf een keer.
          </small>
        </label>
      )}
      <HoursFields value={when} onChange={(changes) => setWhen({ ...when, ...changes })} />
      <fieldset data-field="screens">
        <legend>Op welke schermen</legend>
        <Targets {...options} value={targets} onChange={setTargets} />
      </fieldset>
      {moment && (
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
