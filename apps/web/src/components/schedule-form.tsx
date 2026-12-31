'use client';

import {
  type ContentRef,
  type Recurrence,
  pageSchema,
  playerSchema,
  type SaveSchedule,
  scheduleCheckSchema,
  type ScheduleDetail,
  type ScheduleLevel,
  type ScheduleWarning,
  screenGroupSchema,
  type Target,
} from '@dsignos/contracts';
import { addDays, daysInMonth, toLocal, weekdayOf } from '@dsignos/scheduling';
import { useCallback, useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { PRIORITY_LABELS, repeatText, warningText } from '../lib/labels';
import { ApiForm } from './api-form';
import { ContentSelect, loadChoices } from './content-select';
import { Loaded, useResource } from './resource';
import { Targets, Weekdays } from './targets';
import { useTenant } from './tenant';
import { TimezoneSelect } from './timezone-select';
import { InputProblem } from '../lib/errors';

const playerPages = pageSchema(playerSchema);
const groupPages = pageSchema(screenGroupSchema);

type Repeat = 'once' | 'week' | 'date' | 'weekday' | 'last_weekday' | 'year';

function repeatOf(recurrence: Recurrence | null): Repeat {
  if (!recurrence) return 'once';
  if ('weekdays' in recurrence) return 'week';
  return 'yearly' in recurrence ? 'year' : recurrence.monthly;
}

function toRecurrence(repeat: Repeat, weekdays: number[], until: string | null): Recurrence | null {
  if (repeat === 'once') return null;
  if (repeat === 'week') return { weekdays, until };
  return repeat === 'year' ? { yearly: true, until } : { monthly: repeat, until };
}

/** Every month and year on the day of the start, as far as each month has such a day. */
function rareRepeats(date: string): Exclude<Repeat, 'once' | 'week'>[] {
  const day = Number(date.slice(8));
  return [
    'date',
    ...(day <= 28 ? ['weekday' as const] : []),
    ...(day + 7 > daysInMonth(date) ? ['last_weekday' as const] : []),
    'year',
  ];
}

interface Fields {
  name: string;
  content: ContentRef | null;
  level: ScheduleLevel;
  targets: Target[];
  repeat: Repeat;
  startDate: string;
  startTime: string;
  /** Not used when it repeats every week. */
  endDate: string;
  endTime: string;
  endless: boolean;
  weekdays: number[];
  until: string;
  priority: number;
  timezone: string;
  enabled: boolean;
}

function fieldsOf(schedule: ScheduleDetail): Fields {
  const { name, content, level, targets, start, end, recurrence, priority, timezone, enabled } =
    schedule;
  return {
    ...{ name, level, priority, timezone, enabled },
    content: { type: content.type, id: content.id },
    targets: targets.map(({ type, id }) => ({ type, id })),
    repeat: repeatOf(recurrence),
    startDate: start.slice(0, 10),
    startTime: start.slice(11),
    endDate: (end ?? start).slice(0, 10),
    endTime: end?.slice(11) ?? '',
    endless: end === null,
    weekdays:
      recurrence && 'weekdays' in recurrence
        ? recurrence.weekdays
        : [weekdayOf(start.slice(0, 10))],
    until: recurrence?.until ?? '',
  };
}

function emptyFields(level: ScheduleLevel, timezone: string): Fields {
  const [startDate = '', now = ''] = toLocal(new Date(), timezone).split('T');
  const emergency = level === 'emergency';
  const repeat: Repeat = emergency ? 'once' : 'week';
  return {
    ...{ name: '', content: null, level, targets: [], priority: 2, timezone, enabled: true },
    ...{ repeat, endless: emergency, weekdays: [1, 2, 3, 4, 5, 6, 7], until: '' },
    ...{ startDate, endDate: startDate },
    ...{ startTime: emergency ? now : '09:00', endTime: emergency ? '' : '17:00' },
  };
}

/** Null while there is no content. The browser checks the other required fields. */
function toInput(fields: Fields): SaveSchedule | null {
  const { name, content, level, targets, priority, timezone, enabled } = fields;
  const { repeat, startDate, startTime, endTime, endless, weekdays, until } = fields;
  if (!content) return null;
  // Something that repeats every week and ends before it starts, ends on the next day.
  const nextDay = endTime <= startTime ? addDays(startDate, 1) : startDate;
  const endDate = repeat === 'week' ? nextDay : fields.endDate;
  return {
    ...{ name, content, level, targets, priority, timezone, enabled },
    start: `${startDate}T${startTime}`,
    end: endless && repeat === 'once' ? null : `${endDate}T${endTime}`,
    recurrence: toRecurrence(repeat, weekdays, until || null),
  };
}

interface Props {
  /** The schedule to change, or nothing for a new one. */
  schedule?: ScheduleDetail;
  /** For a new one. */
  level?: ScheduleLevel;
  /** What a new one begins with. */
  start?: Pick<Fields, 'name' | 'content'>;
  onSave: (body: SaveSchedule) => Promise<void>;
}

export function ScheduleForm({ schedule, level = 'scheduled', start, onSave }: Props) {
  const { tenant } = useTenant();
  const [fields, setFields] = useState(() =>
    schedule ? fieldsOf(schedule) : { ...emptyFields(level, tenant.defaultTimezone), ...start },
  );
  /** Shown once. Submitting the same again means that the user accepts them. */
  const [warnings, setWarnings] = useState<ScheduleWarning[]>([]);
  const change = (changes: Partial<Fields>) => {
    setFields((current) => ({ ...current, ...changes }));
    setWarnings([]);
  };
  const choices = useResource(
    useCallback(
      () =>
        Promise.all([
          loadChoices(tenant.id),
          fetchAll('/players', playerPages, tenant.id),
          fetchAll('/screen-groups', groupPages, tenant.id),
        ]),
      [tenant.id],
    ),
  );
  const { repeat, startDate, startTime, endTime } = fields;
  const [once, weekly] = [repeat === 'once', repeat === 'week'];
  const planned = fields.level === 'scheduled';
  const emergency = fields.level === 'emergency';

  async function submit() {
    const input = toInput(fields);
    if (!input) return false;
    if (input.targets.length === 0)
      throw new InputProblem('Kies minstens één scherm of schermgroep.', 'screens');
    if (weekly && fields.weekdays.length === 0)
      throw new InputProblem('Kies minstens één dag.', 'when');
    if (input.end !== null && input.end <= input.start) {
      throw new InputProblem('Het einde moet na het begin liggen.', 'when');
    }
    if (warnings.length === 0) {
      const body = { ...(schedule && { id: schedule.id }), schedule: input };
      const answer = await callApi('/schedules/check', 'POST', body, tenant.id);
      const found = scheduleCheckSchema.parse(answer).warnings;
      if (found.length > 0) {
        setWarnings(found);
        return false;
      }
    }
    await onSave(input);
    return true;
  }

  return (
    <Loaded resource={choices}>
      {([contents, players, groups]) => (
        <ApiForm
          done={emergency ? 'Noodmelding opgeslagen' : 'Planning opgeslagen'}
          about={fields.name}
          submitLabel={
            warnings.length > 0 ? 'Toch opslaan' : emergency ? 'Noodmelding opslaan' : 'Opslaan'
          }
          errors={{
            400: 'Controleer de tijden. Elke maand kan iets hoogstens 28 dagen duren, en elk jaar een jaar. In de nacht dat het zomeruur begint, bestaat het uur na 2:00 niet.',
            409: 'Publiceer deze inhoud eerst.',
          }}
          onSubmit={submit}
        >
          <label>
            Naam
            <input
              value={fields.name}
              maxLength={120}
              required
              onChange={({ target }) => change({ name: target.value })}
            />
          </label>
          <label>
            Wat speelt er
            <ContentSelect
              choices={contents}
              value={fields.content}
              none="Kies een afspeellijst of schermindeling"
              required
              onChange={(content) => change({ content })}
            />
          </label>
          <fieldset data-field="screens">
            <legend>Op welke schermen</legend>
            <Targets
              players={players}
              groups={groups}
              value={fields.targets}
              onChange={(targets) => change({ targets })}
            />
          </fieldset>
          <fieldset data-field="when">
            <legend>Wanneer</legend>
            {fields.level !== 'takeover' && (
              <label>
                Herhaling
                <select
                  value={repeat}
                  onChange={({ target }) =>
                    change({ repeat: target.value as Repeat, endTime: endTime || '17:00' })
                  }
                >
                  <option value="week">Elke week op vaste dagen</option>
                  {startDate !== '' &&
                    rareRepeats(startDate).map((option) => (
                      <option key={option} value={option}>
                        {capital(repeatText(toRecurrence(option, [], null)!, startDate))}
                      </option>
                    ))}
                  <option value="once">Eenmalig</option>
                </select>
                {!once && !weekly && <small>De begindatum bepaalt de dag.</small>}
              </label>
            )}
            {weekly && (
              <Weekdays value={fields.weekdays} onChange={(weekdays) => change({ weekdays })} />
            )}
            <div className="columns even">
              <label>
                {weekly ? 'Vanaf' : 'Begindatum'}
                <input
                  type="date"
                  value={startDate}
                  required
                  onChange={({ target }) => {
                    const date = target.value;
                    const fits =
                      once ||
                      weekly ||
                      date === '' ||
                      rareRepeats(date).some((it) => it === repeat);
                    change({
                      startDate: date,
                      ...(fields.endDate < date && { endDate: date }),
                      ...(!fits && { repeat: 'date' }),
                    });
                  }}
                />
              </label>
              <label>
                Beginuur
                <input
                  type="time"
                  value={startTime}
                  required
                  onChange={({ target }) => change({ startTime: target.value })}
                />
              </label>
              {!(once && fields.endless) && (
                <>
                  {!weekly && (
                    <label>
                      Einddatum
                      <input
                        type="date"
                        min={startDate}
                        value={fields.endDate}
                        required
                        onChange={({ target }) => change({ endDate: target.value })}
                      />
                    </label>
                  )}
                  {weekly && <Until fields={fields} onChange={change} />}
                  <label>
                    Einduur
                    <input
                      type="time"
                      value={endTime}
                      required
                      onChange={({ target }) => change({ endTime: target.value })}
                    />
                    {weekly && endTime !== '' && endTime <= startTime && (
                      <small>Op de volgende dag</small>
                    )}
                  </label>
                  {!once && !weekly && <Until fields={fields} onChange={change} />}
                </>
              )}
            </div>
            {once && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={fields.endless}
                  onChange={({ target }) => change({ endless: target.checked })}
                />
                Doorgaan tot iemand het stopt
              </label>
            )}
            <label>
              Tijdzone
              <TimezoneSelect
                name="timezone"
                value={fields.timezone}
                onChange={(timezone) => change({ timezone })}
              />
            </label>
          </fieldset>
          {!planned ? (
            <p>
              {emergency
                ? 'Een noodmelding gaat voor op alles wat gepland is.'
                : 'Een overname gaat voor op alles wat gepland is, behalve op een noodmelding.'}
            </p>
          ) : (
            <label>
              Prioriteit
              <select
                value={fields.priority}
                onChange={({ target }) => change({ priority: Number(target.value) })}
              >
                {[3, 2, 1].map((value) => (
                  <option key={value} value={value}>
                    {PRIORITY_LABELS[value]}
                  </option>
                ))}
              </select>
              <small>
                Overlappen twee planningen, dan speelt die met de hoogste prioriteit. Bij gelijke
                prioriteit speelt de nieuwste.
              </small>
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              checked={fields.enabled}
              onChange={({ target }) => change({ enabled: target.checked })}
            />
            Ingeschakeld
          </label>
          <Warnings warnings={warnings} />
        </ApiForm>
      )}
    </Loaded>
  );
}

const capital = (text: string) => `${text[0]?.toUpperCase()}${text.slice(1)}`;

function Until({
  fields: { repeat, startDate, until },
  onChange,
}: {
  fields: Fields;
  onChange: (changes: Partial<Fields>) => void;
}) {
  return (
    <label>
      {repeat === 'week'
        ? 'Tot en met (mag leeg blijven)'
        : 'Herhalen tot en met (mag leeg blijven)'}
      <input
        type="date"
        min={startDate}
        value={until}
        onChange={({ target }) => onChange({ until: target.value })}
      />
    </label>
  );
}

export function Warnings({ warnings }: { warnings: ScheduleWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="banner" role="status">
      <ul>
        {warnings.map((warning, index) => (
          <li key={index}>{warningText(warning)}</li>
        ))}
      </ul>
    </div>
  );
}
