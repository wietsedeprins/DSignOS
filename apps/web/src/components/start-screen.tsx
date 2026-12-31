'use client';

import type { Location, Player } from '@dsignos/contracts';
import { callApi } from '../lib/api';
import { problemText } from '../lib/labels';
import { ApiForm, field } from './api-form';
import { PairForm } from './pair-form';
import { useTenant } from './tenant';

interface Props {
  /** One that has no device yet, or nothing. */
  screen: Player | null;
  locations: Location[];
  onChange: () => void;
}

/** First a name for the screen, and then the code that it shows. */
export function StartScreen({ screen, locations, onChange }: Props) {
  const { tenant } = useTenant();
  if (!screen) {
    return (
      <div className="narrow">
        <p>
          Een scherm speelt met een player: een klein kastje dat je aan de televisie hangt. Geef het
          scherm eerst een naam.
        </p>
        <ApiForm
          done="Scherm toegevoegd"
          about={(data) => field(data, 'name')}
          submitLabel="Verder"
          onSubmit={async (data) => {
            const body = { name: field(data, 'name'), locationId: field(data, 'locationId') };
            await callApi('/players', 'POST', body, tenant.id);
            onChange();
          }}
        >
          <label>
            Naam van het scherm
            <input name="name" maxLength={120} placeholder="Bijvoorbeeld: Aan de toog" required />
          </label>
          {locations.length === 1 ? (
            <input type="hidden" name="locationId" value={locations[0]?.id} />
          ) : (
            <label>
              Locatie
              <select name="locationId">
                {locations.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </ApiForm>
      </div>
    );
  }
  return (
    <div className="narrow">
      <ol className="plain">
        <li>Verbind de player met de televisie, met een HDMI-kabel.</li>
        <li>
          Steek een netwerkkabel in de player. Heb je er geen, dan toont het scherm na een minuut
          hoe je met je telefoon je wifi kiest.
        </li>
        <li>Steek de stroom in en zet de televisie op de juiste ingang.</li>
        <li>Wacht tot er een code op het scherm staat, en vul die hier in.</li>
      </ol>
      <PairForm playerId={screen.id} onPaired={onChange} />
      <details>
        <summary>Ik zie geen code</summary>
        <ul className="plain">
          <li>Zwart beeld: kies met de afstandsbediening de andere HDMI-ingang.</li>
          <li>
            Nog altijd zwart: haal de stroom van de player, steek de HDMI-kabel in de poort naast de
            stroom, en zet hem weer aan.
          </li>
          <li>Een melding over de verbinding: kijk of het internet in je zaak werkt.</li>
          <li>
            Staat het beeld op zijn kant, dan moet je installateur de player anders instellen.
          </li>
          <li>
            Heb je nog geen player, stop dan hier. Deze stap staat klaar als je terugkomt via het
            overzicht.
          </li>
        </ul>
      </details>
    </div>
  );
}

/** Between the right code and the first picture. */
export function WaitForScreen({ screen, onCheck }: { screen: Player; onCheck?: () => void }) {
  const { name, status, problem } = screen;
  return (
    <div className="narrow">
      <p role="status">
        {status === 'online'
          ? `${name} is verbonden en haalt de inhoud op. Dat duurt meestal minder dan een minuut.`
          : `${name} is gekoppeld. We wachten tot het scherm zich meldt.`}
      </p>
      {status === 'online' && problem && <p role="alert">Probleem: {problemText(problem)}.</p>}
      {onCheck && (
        <button type="button" className="secondary" onClick={onCheck}>
          Status verversen
        </button>
      )}
      <details>
        <summary>Het duurt lang</summary>
        <ul className="plain">
          <li>Laat de player aan staan, met internet.</li>
          <li>Een grote video downloaden kan enkele minuten duren.</li>
          <li>Gebeurt er na tien minuten niets, haal dan de stroom even van de player.</li>
        </ul>
      </details>
    </div>
  );
}
