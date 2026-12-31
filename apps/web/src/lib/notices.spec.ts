import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  currentNotice,
  dismissNotice,
  failedTitle,
  notifyDone,
  notifyFailed,
  onNotice,
} from './notices';

afterEach(dismissNotice);

describe('notices', () => {
  it('replace each other, and the same text counts as a new one', () => {
    notifyFailed('Niet opgeslagen', 'Kies minstens één dag.');
    notifyDone('Naam opgeslagen', 'Terras');
    const first = currentNotice();
    expect(first).toMatchObject({ kind: 'done', title: 'Naam opgeslagen', about: 'Terras' });
    notifyDone('Naam opgeslagen', 'Terras');
    expect(currentNotice()?.id).not.toBe(first?.id);
  });

  it('tell who listens, until that stops', () => {
    const listener = vi.fn();
    const stop = onNotice(listener);
    notifyDone('Opgeslagen');
    dismissNotice();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(currentNotice()).toBeUndefined();
    stop();
    notifyDone('Opgeslagen');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('name what did not happen', () => {
    expect(failedTitle('Openingsuren opgeslagen')).toBe('Niet opgeslagen');
    expect(failedTitle('Gepubliceerd')).toBe('Niet gepubliceerd');
    expect(failedTitle('Campagne hervat')).toBe('Niet gelukt');
  });
});
