'use client';

import {
  type ContentRef,
  pageSchema,
  playerSchema,
  type SaveSchedule,
  screenGroupSchema,
  type Target,
} from '@dsignos/contracts';
import { addDays, toLocal } from '@dsignos/scheduling';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ApiForm } from '../../../../../components/api-form';
import { ContentSelect, loadChoices } from '../../../../../components/content-select';
import { IfInPlan } from '../../../../../components/not-in-plan';
import { Loaded, useResource } from '../../../../../components/resource';
import { Targets } from '../../../../../components/targets';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';

const playerPages = pageSchema(playerSchema);
const groupPages = pageSchema(screenGroupSchema);
const MINUTE = 60_000;
const NAME_LENGTH = 120;

const DURATIONS = [
  ['15', '15 minuten'],
  ['30', '30 minuten'],
  ['60', '1 uur'],
  ['120', '2 uur'],
  ['240', '4 uur'],
  ['day', 'Tot middernacht'],
  ['endless', 'Tot iemand het stopt'],
] as const;

/** By the clock of the tenant, because a schedule is written down that way. */
function periodFrom(now: number, duration: string, timezone: string) {
  const start = toLocal(new Date(now), timezone);
  if (duration === 'endless') return { start, end: null };
  if (duration === 'day') return { start, end: `${addDays(start.slice(0, 10), 1)}T00:00` };
  // Rounded up, because the start is rounded down to a minute.
  const end = new Date(now + (Number(duration) + 1) * MINUTE);
  return { start, end: toLocal(end, timezone) };
}

export default function TakeoverPage() {
  const { tenant, can } = useTenant();
  const list = `/klanten/${tenant.id}/planning`;
  if (!can('schedules:manage')) return <p role="alert">Je rol laat dit niet toe.</p>;
  return (
    <div className="narrow">
      <p>
        <Link href={list}>Terug naar planning</Link>
      </p>
      <h1>Schermen overnemen</h1>
      <p>
        Toon meteen iets anders, bijvoorbeeld een snelle actie. Daarna volgen de schermen vanzelf
        weer de planning. Alleen een noodmelding gaat hier nog voor.
      </p>
      <IfInPlan feature="takeovers">
        <TakeoverForm list={list} />
      </IfInPlan>
    </div>
  );
}

function TakeoverForm({ list }: { list: string }) {
  const { tenant } = useTenant();
  const router = useRouter();
  const [content, setContent] = useState<ContentRef | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  const [duration, setDuration] = useState('60');
  const [problem, setProblem] = useState<string>();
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
  return (
    <Loaded resource={choices}>
      {([contents, players, groups]) => (
        <ApiForm
          submitLabel="Nu overnemen"
          errors={{
            400: 'Een gekozen scherm of afspeellijst bestaat niet meer. Laad de pagina opnieuw.',
            409: 'Publiceer deze inhoud eerst.',
          }}
          onSubmit={async () => {
            if (!content) return;
            if (targets.length === 0) {
              return setProblem('Kies minstens één scherm of schermgroep.');
            }
            const timezone = tenant.defaultTimezone;
            const name = contents.find(({ id }) => id === content.id)?.name ?? '';
            const body: SaveSchedule = {
              name: `Overname: ${name}`.slice(0, NAME_LENGTH).trim(),
              ...{ content, targets, timezone, level: 'takeover', priority: 2 },
              ...{ ...periodFrom(Date.now(), duration, timezone), recurrence: null, enabled: true },
            };
            await callApi('/schedules', 'POST', body, tenant.id);
            router.push(list);
          }}
        >
          <label>
            Wat moet er spelen
            <ContentSelect
              choices={contents}
              value={content}
              none="Kies een afspeellijst of schermindeling"
              required
              onChange={setContent}
            />
          </label>
          <fieldset>
            <legend>Op welke schermen</legend>
            <Targets
              players={players}
              groups={groups}
              value={targets}
              onChange={(next) => {
                setTargets(next);
                setProblem(undefined);
              }}
            />
          </fieldset>
          <label>
            Hoelang
            <select value={duration} onChange={({ target }) => setDuration(target.value)}>
              {DURATIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <small>Een scherm met internet volgt binnen een minuut.</small>
          {problem && <p role="alert">{problem}</p>}
        </ApiForm>
      )}
    </Loaded>
  );
}
