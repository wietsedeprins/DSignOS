'use client';

import {
  type Member,
  memberSchema,
  pageSchema,
  type TenantRole,
  tenantRoleSchema,
} from '@dsignos/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { ConfirmButton } from '../../../../components/confirm-button';
import { Loaded, useResource } from '../../../../components/resource';
import { useSession } from '../../../../components/session';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import { byName, ROLE_LABELS } from '../../../../lib/labels';

const memberPages = pageSchema(memberSchema);
const LAST_OWNER = { 409: 'Een organisatie heeft minstens één eigenaar nodig.' };

export default function MembersPage() {
  const { tenant, role, can, support } = useTenant();
  const members = useResource(
    useCallback(() => fetchAll('/members', memberPages, tenant.id), [tenant.id]),
  );
  // Only an owner may appoint, change or remove owners.
  const roles = tenantRoleSchema.options.filter((option) => option !== 'owner' || role === 'owner');
  const manage = can('members:manage');
  return (
    <>
      <h1>Leden</h1>
      {support && <p>In supportmodus kun je leden bekijken, maar niet wijzigen.</p>}
      <Loaded resource={members}>
        {(all) => (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Naam</th>
                  <th scope="col">E-mailadres</th>
                  <th scope="col">Rol</th>
                  {manage && <th scope="col">Verwijderen</th>}
                </tr>
              </thead>
              <tbody>
                {byName(all, ({ displayName }) => displayName).map((member) => (
                  <MemberRow
                    key={`${member.userId} ${member.role}`}
                    member={member}
                    roles={roles}
                    manage={manage}
                    onChange={members.reload}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
      {manage && <AddMember roles={roles} onAdded={members.reload} />}
    </>
  );
}

interface RowProps {
  member: Member;
  roles: TenantRole[];
  manage: boolean;
  onChange: () => void;
}

function MemberRow({ member, roles, manage, onChange }: RowProps) {
  const router = useRouter();
  const session = useSession();
  const { tenant } = useTenant();
  const [role, setRole] = useState(member.role);
  const path = `/members/${member.userId}`;
  const isMe = member.userId === session.me.user.id;
  const editable = manage && roles.includes(member.role);
  return (
    <tr>
      <td>
        {member.displayName}
        {isMe && ' (jij)'}
        {member.pending && <small>Heeft nog geen wachtwoord gekozen</small>}
      </td>
      <td>{member.email}</td>
      <td>
        {editable ? (
          <ApiForm
            done="Rol opgeslagen"
            about={`${member.displayName}: ${ROLE_LABELS[role]}`}
            submitLabel="Rol opslaan"
            hideSubmit={role === member.role}
            errors={LAST_OWNER}
            onSubmit={async () => {
              await callApi(path, 'PATCH', { role }, tenant.id);
              if (isMe) session.reload();
              onChange();
            }}
          >
            <select
              aria-label={`Rol van ${member.displayName}`}
              value={role}
              onChange={(event) => setRole(tenantRoleSchema.parse(event.target.value))}
            >
              {roles.map((option) => (
                <option key={option} value={option}>
                  {ROLE_LABELS[option]}
                </option>
              ))}
            </select>
          </ApiForm>
        ) : (
          ROLE_LABELS[member.role]
        )}
      </td>
      {manage && (
        <td>
          {editable && (
            <ConfirmButton
              done={isMe ? 'Organisatie verlaten' : 'Lid verwijderd'}
              about={isMe ? tenant.name : member.displayName}
              label={isMe ? 'Organisatie verlaten' : 'Verwijderen'}
              question={
                isMe
                  ? `${tenant.name} verlaten? Je verliest meteen je toegang.`
                  : `${member.displayName} verwijderen uit ${tenant.name}?`
              }
              confirmLabel={isMe ? 'Ja, verlaten' : 'Ja, verwijderen'}
              errors={LAST_OWNER}
              onConfirm={async () => {
                await callApi(path, 'DELETE', undefined, tenant.id);
                if (isMe) router.replace('/');
                else onChange();
              }}
            />
          )}
        </td>
      )}
    </tr>
  );
}

function AddMember({ roles, onAdded }: { roles: TenantRole[]; onAdded: () => void }) {
  const { tenant } = useTenant();
  const [added, setAdded] = useState(0);
  return (
    <section className="narrow">
      <h2>Lid toevoegen</h2>
      <ApiForm
        done="Lid toegevoegd"
        about={(data) => `${field(data, 'email')} krijgt een e-mail met uitleg.`}
        // A new key empties the fields for the next member.
        key={added}
        submitLabel="Lid toevoegen"
        errors={{
          409: 'Deze persoon is al lid.',
          429: 'Je hebt veel leden toegevoegd. Probeer het over een uur opnieuw.',
        }}
        onSubmit={async (data) => {
          const email = field(data, 'email');
          await callApi(
            '/members',
            'POST',
            { email, displayName: field(data, 'displayName'), role: field(data, 'role') },
            tenant.id,
          );
          setAdded((count) => count + 1);
          onAdded();
        }}
      >
        <label>
          Naam
          <input name="displayName" maxLength={120} required />
        </label>
        <label>
          E-mailadres
          <input name="email" type="email" maxLength={254} required />
        </label>
        <label>
          Rol
          <select name="role" defaultValue="viewer">
            {roles.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
        </label>
      </ApiForm>
    </section>
  );
}
