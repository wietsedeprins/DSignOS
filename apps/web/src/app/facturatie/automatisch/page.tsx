'use client';

import { type BillingSettings, billingSettingsSchema } from '@dsignos/contracts';
import { useState } from 'react';
import { ApiForm, field } from '../../../components/api-form';
import { BillingNav } from '../../../components/billing-nav';
import { ConfirmButton } from '../../../components/confirm-button';
import { Loaded, useResource } from '../../../components/resource';
import { callApi } from '../../../lib/api';

const PATH = '/platform/billing/settings';
const load = async () => billingSettingsSchema.parse(await callApi(PATH));

const NAMES = ['Eerste herinnering', 'Tweede herinnering', 'Laatste herinnering'];

export default function AutomaticPage() {
  const settings = useResource(load);
  return (
    <>
      <h1>Automatisch versturen</h1>
      <BillingNav />
      <Loaded resource={settings}>{(loaded) => <Settings settings={loaded} />}</Loaded>
    </>
  );
}

function Settings({ settings }: { settings: BillingSettings }) {
  const [saved, setSaved] = useState(false);
  const [mailed, setMailed] = useState(false);
  return (
    <div className="narrow">
      <ApiForm
        submitLabel="Opslaan"
        errors={{ 400: 'Elke herinnering moet later komen dan de vorige.' }}
        onSubmit={async (data) => {
          setSaved(false);
          await callApi(PATH, 'PUT', {
            autoSend: data.has('autoSend'),
            autoSendDay: Number(field(data, 'autoSendDay')),
            reminders: data.has('reminders'),
            reminderDays: NAMES.map((_, index) => Number(field(data, `days${index}`))),
            mentionCosts: data.has('mentionCosts'),
          });
          setSaved(true);
        }}
      >
        <h2>Facturen</h2>
        <label className="check">
          <input name="autoSend" type="checkbox" defaultChecked={settings.autoSend} />
          Facturen automatisch versturen
        </label>
        <label>
          Vanaf welke dag van de maand
          <input
            name="autoSendDay"
            type="number"
            min={1}
            max={20}
            defaultValue={settings.autoSendDay}
            required
          />
          <small>
            Een concept wacht altijd minstens een dag, zodat je het nog kunt nakijken. Een concept
            met een probleem, van een vorige maand of van een klant zonder toegang verstuur je zelf.
          </small>
        </label>

        <h2>Herinneringen</h2>
        <label className="check">
          <input name="reminders" type="checkbox" defaultChecked={settings.reminders} />
          Herinneringen sturen voor facturen die te laat zijn
        </label>
        <p>
          Ze gaan per e-mail naar het adres voor facturen, met een link om te betalen. Net ervoor
          kijkt DSignOS bij Mollie of er al betaald is. Ook wie nu al te laat is, krijgt eerst de
          eerste herinnering. Voor testfacturen gaat er niets weg.
        </p>
        {NAMES.map((name, index) => (
          <label key={name}>
            {name}, aantal dagen na de vervaldag
            <input
              name={`days${index}`}
              type="number"
              min={1}
              max={90}
              defaultValue={settings.reminderDays[index]}
              required
            />
          </label>
        ))}
        <label className="check">
          <input name="mentionCosts" type="checkbox" defaultChecked={settings.mentionCosts} />
          In de laatste herinnering vermelden dat interest en 40 euro kosten mogelijk zijn
        </label>
        <small>
          DSignOS rekent die kosten nooit zelf aan. Laat de tekst eerst nakijken door je boekhouder
          of jurist.
        </small>
        <p>Facturen en herinneringen vertrekken op weekdagen tussen 9 en 17 uur.</p>
        {saved && <p role="status">Opgeslagen.</p>}
      </ApiForm>

      <h2>Voorbeeld</h2>
      <p>Bekijk de drie herinneringen in je eigen mailbox, zoals ze nu zijn opgeslagen.</p>
      <ConfirmButton
        harmless
        label="Mail mij een voorbeeld"
        question="De drie herinneringen als voorbeeld naar je eigen adres sturen?"
        confirmLabel="Ja, stuur"
        errors={{ 502: 'De mailserver nam de mail niet aan. Kijk de mailinstellingen na.' }}
        onConfirm={async () => {
          setMailed(false);
          await callApi(`${PATH}/examples`, 'POST');
          setMailed(true);
        }}
      />
      {mailed && <p role="status">Verstuurd.</p>}
    </div>
  );
}
