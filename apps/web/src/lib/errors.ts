import { ApiError } from './api';

/** Dutch text per HTTP status. The API itself answers in English. */
export type ErrorTexts = Record<number, string>;

const DEFAULTS: ErrorTexts = {
  400: 'Controleer wat je hebt ingevuld.',
  401: 'Je bent niet meer ingelogd. Log opnieuw in.',
  403: 'Je hebt hier geen toegang toe.',
  404: 'Dit bestaat niet of niet meer.',
  429: 'Te veel pogingen. Probeer het later opnieuw.',
};

export function describeError(cause: unknown, texts: ErrorTexts = {}): string {
  const status = cause instanceof ApiError ? cause.status : 0;
  return texts[status] ?? DEFAULTS[status] ?? 'Er ging iets mis. Probeer het opnieuw.';
}
