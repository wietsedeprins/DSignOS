export interface Notice {
  /** Another one for every notice, so that the same text twice still shows as something new. */
  id: number;
  kind: 'done' | 'failed';
  title: string;
  about: string | undefined;
  /** What has to be filled in differently, when that is known. */
  field: Element | undefined;
}

let current: Notice | undefined;
let lastId = 0;
const listeners = new Set<() => void>();

function show(notice: Notice | undefined) {
  current = notice;
  for (const listener of listeners) listener();
}

/**
 * Says that something was saved, added or removed. It is kept outside the pages, so it stays on the
 * screen when the user goes on to another one. A new notice takes the place of the last one.
 */
export function notifyDone(title: string, about?: string) {
  show({ id: ++lastId, kind: 'done', title, about, field: undefined });
}

/** Says that something did not work. The page also says so itself, next to the button. */
export function notifyFailed(title: string, about: string, field?: Element) {
  show({ id: ++lastId, kind: 'failed', title, about, field });
}

export function dismissNotice() {
  show(undefined);
}

export const currentNotice = () => current;

export function onNotice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** "Openingsuren opgeslagen" did not happen, so then it says "Niet opgeslagen". */
export function failedTitle(done: string): string {
  const what = /(opgeslagen|gepubliceerd|toegevoegd|verwijderd|verstuurd)$/i.exec(done)?.[1];
  return what ? `Niet ${what.toLowerCase()}` : 'Niet gelukt';
}
