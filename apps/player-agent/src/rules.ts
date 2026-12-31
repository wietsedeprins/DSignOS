import { type MomentAction, momentActionSchema } from '@dsignos/contracts';
import {
  type DeviceSettings,
  deviceSettingsSchema,
  type Manifest,
  PLAIN_DEVICE,
  type TvOrder,
} from '@dsignos/player-protocol';
import { isOpenAt, isRunning, nextChange, toLocal } from '@dsignos/scheduling';
import { z } from 'zod';
import type { Store } from './store.js';

const savedSchema = z.object({ timezone: z.string(), settings: deviceSettingsSchema });
const byHandSchema = z.object({
  power: z.enum(['on', 'off']),
  /** What the television would do by itself when somebody asked for something else. */
  instead: z.string(),
  until: z.number().nullable(),
});

type Known = { json: string | null; timezone: string; settings: DeviceSettings };
const PLAIN = { timezone: 'Europe/Brussels', settings: PLAIN_DEVICE };

type Automatic = { wanted: TvOrder['wanted']; hdmi: number | null };
export type Television = Automatic & { byHand: boolean };
export type Urgency = 'emergency' | 'takeover' | null;

/** A restart that was missed by more than this waits for the next day. */
const RESTART_WITHIN_MINUTES = 15;
/** So that a device that has just started does not do it again. */
const LONG_ENOUGH_ON_SECONDS = 60 * 60;

/**
 * When the television is on, how loud it is, and what waits for the night. Follows the newest
 * manifest, also while its files are still on their way: hours must not wait for a large video.
 */
export class Rules {
  private revision = 0;
  private hasRestarted = false;
  /** What was read last, because it is asked many times a second. */
  private known: Known | null = null;

  constructor(private readonly store: Store) {}

  follow({ timezone, device = PLAIN_DEVICE }: Manifest): void {
    this.store.device = JSON.stringify({ timezone, settings: device });
  }

  /** Emergencies are always visible. A takeover only comes back from another device. */
  television(time: number, urgency: Urgency): Television {
    if (urgency === 'emergency') return { wanted: 'on', hdmi: null, byHand: false };
    const automatic = this.automatic(time);
    const power = this.byHand(time, automatic);
    if (power) return { wanted: power, hdmi: null, byHand: true };
    if (urgency === 'takeover' && automatic.wanted === 'input') {
      return { wanted: this.isOpen(time) ? 'on' : 'off', hdmi: null, byHand: false };
    }
    return { ...automatic, byHand: false };
  }

  order(time: number, urgency: Urgency): TvOrder {
    const { byHand, ...wish } = this.television(time, urgency);
    const { hours, moments, tvOff } = this.current.settings;
    const controlled =
      byHand ||
      this.revision > 0 ||
      hours !== null ||
      moments.some(({ action }) => actionOf(action)?.type === 'input');
    return { ...wish, how: tvOff, controlled, revision: this.revision };
  }

  /** Until the place opens or closes, or another device gets its turn. Null follows the hours. */
  switchTv(power: 'on' | 'off' | null, time: number): void {
    // Also when nothing changes: somebody may have used the remote control in the meantime.
    this.revision++;
    const automatic = this.automatic(time);
    const { settings, timezone } = this.current;
    const until = settings.hours && nextChange(settings.hours, timezone, new Date(time));
    this.store.tvByHand =
      power === null || power === automatic.wanted
        ? null
        : JSON.stringify({
            ...{ power, instead: JSON.stringify(automatic) },
            until: until?.getTime() ?? null,
          });
  }

  volume(time: number): number {
    const moment = this.loudness(time);
    // A choice of before this moment does not count during it.
    if (this.store.volumeMoment !== (moment?.id ?? null)) this.store.volumeMoment = null;
    return moment && this.store.volumeMoment === null ? moment.volume : this.store.volume;
  }

  setVolume(percent: number, time: number): void {
    this.store.volume = percent;
    this.store.volumeMoment = this.loudness(time)?.id ?? null;
  }

  mayDownload(time: number): boolean {
    const { downloadHours } = this.current.settings;
    if (!downloadHours) return true;
    const { startTime, endTime } = downloadHours;
    const now = this.clock(time);
    return startTime < endTime
      ? now >= startTime && now < endTime
      : now >= startTime || now < endTime;
  }

  /** Answers true once, at the hour for it. */
  mustRestart(time: number, uptimeSeconds: number, urgency: Urgency): boolean {
    const { restartAt } = this.current.settings;
    if (!restartAt || this.hasRestarted || urgency !== null) return false;
    if (uptimeSeconds < LONG_ENOUGH_ON_SECONDS) return false;
    const late = (minutesOf(this.clock(time)) - minutesOf(restartAt) + 24 * 60) % (24 * 60);
    this.hasRestarted = late < RESTART_WITHIN_MINUTES;
    return this.hasRestarted;
  }

  private automatic(time: number): Automatic {
    const input = this.running(time, 'input');
    // A match can go on after closing time.
    if (input) return { wanted: 'input', hdmi: input.hdmi };
    return { wanted: this.isOpen(time) ? 'on' : 'off', hdmi: null };
  }

  private isOpen(time: number): boolean {
    const { settings, timezone } = this.current;
    return !settings.hours || isOpenAt(settings.hours, timezone, new Date(time));
  }

  private byHand(time: number, automatic: Automatic): 'on' | 'off' | null {
    const { tvByHand } = this.store;
    if (tvByHand === null) return null;
    const choice = byHandSchema.safeParse(JSON.parse(tvByHand)).data;
    const isOver =
      !choice ||
      choice.instead !== JSON.stringify(automatic) ||
      (choice.until !== null && time >= choice.until);
    if (!isOver) return choice.power;
    this.store.tvByHand = null;
    return null;
  }

  private loudness(time: number) {
    return this.running(time, 'volume');
  }

  /** Of moments at the same time, the last one counts. */
  private running<T extends MomentAction['type']>(time: number, type: T) {
    const { settings, timezone } = this.current;
    const local = toLocal(new Date(time), timezone);
    const running = settings.moments.flatMap(({ id, action, when }) => {
      const known = actionOf(action);
      return known?.type === type && isRunning(when, local) ? [{ id, ...known }] : [];
    });
    return (running.at(-1) ?? null) as ({ id: string } & Extract<MomentAction, { type: T }>) | null;
  }

  private clock(time: number): string {
    return toLocal(new Date(time), this.current.timezone).slice(11, 16);
  }

  private get current(): Known {
    const { device } = this.store;
    if (this.known?.json !== device) {
      const saved = device === null ? null : savedSchema.safeParse(JSON.parse(device));
      const { timezone, settings } = saved?.data ?? PLAIN;
      this.known = { json: device, timezone, settings };
    }
    return this.known;
  }
}

/** Null for something that only a newer player knows. */
const actionOf = (action: unknown): MomentAction | null =>
  momentActionSchema.safeParse(action).data ?? null;

function minutesOf(clock: string): number {
  const [hours, minutes] = clock.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}
