import { randomUUID } from 'node:crypto';
import type { PlaybackEvent } from '@dsignos/contracts';
import type { AdOffer, AdRequest } from '@dsignos/player-protocol';
import { toLocal } from '@dsignos/scheduling';
import type { BookedAd, Program } from './program.js';
import type { Store } from './store.js';

const dayOf = (time: number, timezone: string) => toLocal(new Date(time), timezone).slice(0, 10);

/** Chooses which advertisement comes in a place. Everything it needs is on this device. */
export class Ads {
  /** Not reported yet, so not counted in the store. By event id. */
  private readonly offers = new Map<string, { bookingId: string } & AdRequest>();
  /** Counts up, to let bookings take turns. */
  private turn = 0;
  private readonly lastTurn = new Map<string, number>();

  constructor(private readonly store: Store) {}

  /** Null leaves the place empty: the content of the customer itself goes on. */
  offer(program: Program | null, request: AdRequest, now: number): AdOffer | null {
    this.forget(request);
    // The page may still show what the schedule has just replaced.
    if (!program || program.at(now)?.key !== request.key) return null;
    const [choice] = program.ads
      .filter(({ placementId }) => placementId === request.placementId)
      .flatMap((ad) => this.eligible(ad, now) ?? [])
      .sort((a, b) => this.turnOf(a.ad) - this.turnOf(b.ad) || (a.ad.id < b.ad.id ? -1 : 1));
    if (!choice) return null;

    const { ad, creative, startBefore } = choice;
    const eventId = randomUUID();
    this.lastTurn.set(ad.id, ++this.turn);
    this.offers.set(eventId, { bookingId: ad.id, ...request });
    return {
      ...{ eventId, startBefore, item: creative.item },
      manifestVersion: program.manifest.version,
      ad: { bookingId: ad.id, campaignId: ad.campaignId, creativeId: creative.id },
    };
  }

  /** Only what was shown from start to end counts. `isNew` is false for a report that came before. */
  played(event: PlaybackEvent, isNew: boolean, program: Program | null): void {
    this.offers.delete(event.eventId);
    if (!event.ad || !isNew || event.result !== 'completed') return;
    const { bookingId } = event.ad;
    const timezone =
      program?.ads.find(({ id }) => id === bookingId)?.rule.timezone ??
      program?.manifest.timezone ??
      'UTC';
    const startedAt = Date.parse(event.startedAt);
    this.store.countAd(bookingId, dayOf(startedAt, timezone), startedAt);
  }

  private eligible(ad: BookedAd, now: number) {
    const span = ad.spanAt(now);
    if (!span) return null;
    const { total, today } = this.store.adCounts(
      ad.id,
      dayOf(now, ad.rule.timezone),
      ad.share?.played ?? 0,
    );
    const offered = [...this.offers.values()].filter(({ bookingId }) => bookingId === ad.id).length;
    if (ad.maxPlaysPerDay !== null && today + offered >= ad.maxPlaysPerDay) return null;
    if (total + offered >= ad.allowedAt(now)) return null;
    const creative = ad.creatives[(total + offered) % ad.creatives.length];
    if (!creative) return null;
    // It must also end within the hours that were booked.
    const startBefore = span.end - creative.durationMs;
    return now < startBefore ? { ad, creative, startBefore } : null;
  }

  private turnOf({ id }: BookedAd): number {
    return this.lastTurn.get(id) ?? 0;
  }

  /**
   * A zone asks for the next advertisement while at most one other plays. Anything older in that
   * zone, or of content that is gone, was never shown.
   */
  private forget({ key, zone }: AdRequest): void {
    const sameZone: string[] = [];
    for (const [id, offer] of this.offers) {
      if (offer.key !== key) this.offers.delete(id);
      else if (offer.zone === zone) sameZone.push(id);
    }
    for (const id of sameZone.slice(0, -1)) this.offers.delete(id);
  }
}
