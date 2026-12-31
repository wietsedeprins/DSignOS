'use client';

import {
  adPlacementSchema,
  type Booking,
  type CampaignDetail,
  pageSchema,
  playerSchema,
  type SaveBooking,
  screenGroupSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { bookingText, playsText } from '../lib/labels';
import { BookingForm, type Inventory } from './booking-form';
import { ConfirmButton } from './confirm-button';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const placementPages = pageSchema(adPlacementSchema);
const playerPages = pageSchema(playerSchema);
const groupPages = pageSchema(screenGroupSchema);

interface Props {
  campaign: CampaignDetail;
  path: string;
  onChange: () => void;
}

/** Where, when and how often a campaign plays. */
export function CampaignBookings({ campaign, path, onChange }: Props) {
  const { tenant, can, has } = useTenant();
  const { status, bookings } = campaign;
  const agreed = status === 'approved' || status === 'paused';
  // What somebody approved, only somebody who may approve can change.
  const allowed = can(agreed ? 'ads:approve' : 'ads:manage');
  const manage = allowed && has('ads');
  const inventory = useResource(
    useCallback(async (): Promise<Inventory> => {
      const [placements, players, groups] = await Promise.all([
        fetchAll('/ad-placements', placementPages, tenant.id),
        fetchAll('/players', playerPages, tenant.id),
        fetchAll('/screen-groups', groupPages, tenant.id),
      ]);
      return { placements, players, groups };
    }, [tenant.id]),
  );
  const save = async (bookingPath: string, method: 'POST' | 'PUT', body: SaveBooking) => {
    await callApi(bookingPath, method, body, tenant.id);
    onChange();
  };
  return (
    <section>
      <h2>Boekingen</h2>
      {bookings.length === 0 && <p>Er is nog niets geboekt.</p>}
      {agreed && !allowed && can('ads:manage') && (
        <p>Na goedkeuring kan alleen een eigenaar of beheerder de boekingen wijzigen.</p>
      )}
      {status === 'submitted' && manage && (
        <p>Wijzig je een boeking, dan moet je de campagne opnieuw indienen.</p>
      )}
      <Loaded resource={inventory}>
        {(all) => (
          <>
            {bookings.length > 0 && (
              <ul className="cards" aria-label="Boekingen">
                {bookings.map((booking) => (
                  <Item
                    key={JSON.stringify(booking)}
                    booking={booking}
                    inventory={all}
                    manage={manage}
                    onSave={(body) => save(`${path}/bookings/${booking.id}`, 'PUT', body)}
                    onRemove={async () => {
                      const own = `${path}/bookings/${booking.id}`;
                      await callApi(own, 'DELETE', undefined, tenant.id);
                      onChange();
                    }}
                  />
                ))}
              </ul>
            )}
            {manage &&
              (all.placements.length === 0 ? (
                <p>
                  <Link href={`/klanten/${tenant.id}/reclame/plaatsen`}>
                    Maak eerst een reclameplaats.
                  </Link>
                </p>
              ) : (
                // A new booking closes and empties the form.
                <details key={bookings.length} open={bookings.length === 0}>
                  <summary>Boeking toevoegen</summary>
                  <div className="narrow">
                    <BookingForm
                      inventory={all}
                      onSave={(body) => save(`${path}/bookings`, 'POST', body)}
                    />
                  </div>
                </details>
              ))}
          </>
        )}
      </Loaded>
    </section>
  );
}

interface ItemProps {
  booking: Booking;
  inventory: Inventory;
  manage: boolean;
  onSave: (body: SaveBooking) => Promise<void>;
  onRemove: () => Promise<void>;
}

function Item({ booking, inventory, manage, onSave, onRemove }: ItemProps) {
  const [editing, setEditing] = useState(false);
  const { placement, targets, plays, finished } = booking;
  return (
    <li>
      <h3>
        {placement.name}
        {finished && ' (voorbij)'}
      </h3>
      <p>
        {bookingText(booking)}
        <br />
        Op {targets.map(({ name }) => name).join(', ') || 'geen enkel scherm meer'}
        <br />
        {playsText(booking)}
      </p>
      {manage && (
        <div className="actions">
          <button type="button" className="secondary" onClick={() => setEditing(!editing)}>
            {editing ? 'Niet wijzigen' : 'Wijzigen'}
          </button>
          {plays === 0 && (
            <ConfirmButton
              done="Boeking verwijderd"
              about={placement.name}
              label="Verwijderen"
              question={`De boeking voor ${placement.name} verwijderen?`}
              confirmLabel="Ja, verwijderen"
              errors={{ 409: 'Hiervan is al iets afgespeeld, dus ze blijft voor het rapport.' }}
              onConfirm={onRemove}
            />
          )}
        </div>
      )}
      {editing && (
        <div className="narrow">
          <BookingForm inventory={inventory} booking={booking} onSave={onSave} />
        </div>
      )}
    </li>
  );
}
