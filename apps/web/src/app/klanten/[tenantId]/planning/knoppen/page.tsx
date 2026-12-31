'use client';

import {
  keyOf,
  pageSchema,
  playerSchema,
  screenGroupSchema,
  type Trigger,
  triggersSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { loadChoices } from '../../../../../components/content-select';
import { NotInPlan } from '../../../../../components/not-in-plan';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { TriggerForm, type TriggerOptions } from '../../../../../components/trigger-form';
import { callApi, fetchAll } from '../../../../../lib/api';
import { inputText, namesText } from '../../../../../lib/labels';

const playerPages = pageSchema(playerSchema);
const groupPages = pageSchema(screenGroupSchema);

export default function TriggersPage() {
  const { tenant, can, has } = useTenant();
  const [added, setAdded] = useState(0);
  const resource = useResource(
    useCallback(async () => {
      const [triggers, contents, players, groups] = await Promise.all([
        callApi('/triggers', 'GET', undefined, tenant.id),
        loadChoices(tenant.id),
        fetchAll('/players', playerPages, tenant.id),
        fetchAll('/screen-groups', groupPages, tenant.id),
      ]);
      return { triggers: triggersSchema.parse(triggers), options: { contents, players, groups } };
    }, [tenant.id]),
  );
  return (
    <>
      <p>
        <Link href={`/klanten/${tenant.id}/planning`}>Terug naar planning</Link>
      </p>
      <h1>Knoppen en sensoren</h1>
      <p>
        Laat een scherm iets tonen als iemand op een knop drukt of een sensor iets merkt. Daarna
        volgt het scherm vanzelf weer de planning. Een noodmelding gaat altijd voor.
      </p>
      <NotInPlan feature="interactive" />
      <Loaded resource={resource}>
        {({ triggers, options }) => (
          <>
            {triggers.length === 0 ? (
              <p>Er zijn nog geen knoppen of sensoren.</p>
            ) : (
              <ul className="cards" aria-label="Knoppen en sensoren">
                {triggers.map((trigger) => (
                  <Card
                    key={JSON.stringify(trigger)}
                    {...{ trigger, triggers, options, onChange: resource.reload }}
                  />
                ))}
              </ul>
            )}
            {can('schedules:manage') && has('interactive') && (
              <section className="narrow" aria-label="Knop of sensor toevoegen">
                <h2>Knop of sensor toevoegen</h2>
                <TriggerForm
                  key={added}
                  options={options}
                  onSave={async (body) => {
                    await callApi('/triggers', 'POST', body, tenant.id);
                    setAdded((value) => value + 1);
                    resource.reload();
                  }}
                />
              </section>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

interface CardProps {
  trigger: Trigger;
  triggers: Trigger[];
  options: TriggerOptions;
  onChange: () => void;
}

/** Those that share a screen and a key. On that screen, only the oldest works. */
const doublesOf = (
  trigger: Trigger,
  { triggers, options }: Pick<CardProps, 'triggers' | 'options'>,
) => {
  const screensOf = ({ targets }: Trigger) =>
    options.players.filter(({ id, screenGroup }) =>
      targets.some((target) => target.id === id || target.id === screenGroup?.id),
    );
  const mine = new Set(screensOf(trigger).map(({ id }) => id));
  return triggers.filter(
    (other) =>
      other.id !== trigger.id &&
      other.enabled &&
      keyOf(other.input) === keyOf(trigger.input) &&
      screensOf(other).some(({ id }) => mine.has(id)),
  );
};

function Card({ trigger, triggers, options, onChange }: CardProps) {
  const { tenant, can, has } = useTenant();
  const { id, name, input, content, targets, enabled } = trigger;
  const path = `/triggers/${id}`;
  const doubles = enabled ? doublesOf(trigger, { triggers, options }) : [];
  return (
    <li>
      <h2>{name}</h2>
      <p>
        {inputText(input)}
        {!enabled && ' · staat uit'}
      </p>
      <p>
        Toont “{content.name}” op{' '}
        {targets.length === 0 ? 'geen enkel scherm meer' : namesText(targets.map((it) => it.name))}.
      </p>
      {doubles.length > 0 && (
        <p role="note">
          {namesText(doubles.map((it) => it.name))} gebruikt dezelfde toets of pin op hetzelfde
          scherm. Daar werkt alleen de oudste.
        </p>
      )}
      {can('schedules:manage') && (
        <>
          <ConfirmButton
            done="Knop of sensor verwijderd"
            about={name}
            label="Verwijderen"
            question={`${name} definitief verwijderen?`}
            confirmLabel="Ja, verwijderen"
            onConfirm={async () => {
              await callApi(path, 'DELETE', undefined, tenant.id);
              onChange();
            }}
          />
          {has('interactive') && (
            <details>
              <summary>Wijzigen</summary>
              <TriggerForm
                {...{ trigger, options }}
                onSave={async (body) => {
                  await callApi(path, 'PUT', body, tenant.id);
                  onChange();
                }}
              />
            </details>
          )}
        </>
      )}
    </li>
  );
}
