'use client';

import { type MfaSetup, mfaRecoverySchema, mfaSetupSchema } from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import { ApiForm, field } from './api-form';
import { QrCode } from './qr-code';
import { useSession } from './session';

const WRONG_CODE = { 403: 'Deze code klopt niet, of is al gebruikt. Wacht op de volgende code.' };

/** Switches the second step of the login on, and shows the recovery codes once. */
export function SecondStep() {
  const { me, reload } = useSession();
  const [setup, setSetup] = useState<MfaSetup>();
  const [codes, setCodes] = useState<string[]>();

  if (codes) {
    return (
      <section aria-label="Herstelcodes">
        <h2>Bewaar je herstelcodes</h2>
        <p>
          Met zo&apos;n code log je in als je je telefoon kwijt bent. Elke code werkt één keer.
          Bewaar ze op een veilige plaats, want je ziet ze hier maar één keer.
        </p>
        <ul className="codes">
          {codes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => {
            setCodes(undefined);
            setSetup(undefined);
            reload();
          }}
        >
          Ik heb ze bewaard
        </button>
      </section>
    );
  }

  const redeem = (path: string) => async (data: FormData) => {
    const answer = await callApi(path, 'POST', { code: field(data, 'code') });
    setCodes(mfaRecoverySchema.parse(answer).recoveryCodes);
  };

  if (me.mfa.enabled) {
    return (
      <section>
        <h2>Tweestapsverificatie</h2>
        <p role="status">Staat aan. Bij het inloggen vragen we een code van je telefoon.</p>
        <details>
          <summary>Nieuwe herstelcodes maken</summary>
          <p>Je oude herstelcodes werken daarna niet meer.</p>
          <ApiForm
            done={null}
            submitLabel="Nieuwe codes maken"
            errors={WRONG_CODE}
            onSubmit={redeem('/auth/mfa/recovery-codes')}
          >
            <CodeField />
          </ApiForm>
        </details>
        {!me.mfa.required && (
          <details>
            <summary>Uitzetten</summary>
            <ApiForm
              done="Tweestapsverificatie uitgezet"
              submitLabel="Uitzetten"
              errors={WRONG_CODE}
              onSubmit={async (data) => {
                await callApi('/auth/mfa/disable', 'POST', { code: field(data, 'code') });
                reload();
              }}
            >
              <CodeField />
            </ApiForm>
          </details>
        )}
      </section>
    );
  }

  return (
    <section>
      <h2>Tweestapsverificatie</h2>
      <p>
        {me.mfa.required
          ? 'Als medewerker van DSignOS moet je dit instellen voor je verder kan.'
          : 'Bescherm je account met een code van je telefoon, naast je wachtwoord.'}{' '}
        Je hebt een app nodig zoals Google Authenticator, Microsoft Authenticator of 1Password.
      </p>
      {setup ? (
        <>
          <ol>
            <li>Scan deze code met de app.</li>
            <li>Vul de zes cijfers in die de app toont.</li>
          </ol>
          <QrCode text={setup.uri} label="QR-code voor je authenticator-app" />
          <p>
            Lukt scannen niet? Typ dan deze sleutel in de app:{' '}
            <code className="secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
          </p>
          <ApiForm
            done={null}
            submitLabel="Aanzetten"
            errors={WRONG_CODE}
            onSubmit={redeem('/auth/mfa/enable')}
          >
            <CodeField />
          </ApiForm>
        </>
      ) : (
        <ApiForm
          done={null}
          submitLabel="Instellen"
          errors={{ 403: 'Dit wachtwoord klopt niet.' }}
          onSubmit={async (data) => {
            const body = { password: field(data, 'password') };
            setSetup(mfaSetupSchema.parse(await callApi('/auth/mfa/setup', 'POST', body)));
          }}
        >
          <label>
            Je wachtwoord
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
        </ApiForm>
      )}
    </section>
  );
}

export function CodeField({ autoFocus }: { autoFocus?: boolean }) {
  return (
    <label>
      Code uit de app, of een herstelcode
      <input
        name="code"
        autoFocus={autoFocus}
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        minLength={6}
        maxLength={20}
        required
      />
    </label>
  );
}
