import { ApiError } from './api';

/** Dutch text per HTTP status, or per code of the API. The API itself answers in English. */
export type ErrorTexts = Record<number | string, string>;

const DEFAULTS: ErrorTexts = {
  400: 'Controleer wat je hebt ingevuld.',
  401: 'Je bent niet meer ingelogd. Log opnieuw in.',
  403: 'Je hebt hier geen toegang toe.',
  404: 'Dit bestaat niet of niet meer.',
  FEATURE_NOT_IN_PLAN: 'Dit zit niet in je abonnement.',
  429: 'Te veel pogingen. Probeer het later opnieuw.',
};

/** Something that the user has to fill in differently, found before anything was sent. */
export class InputProblem extends Error {
  constructor(
    message: string,
    /** The `data-field` of the part of the form that it is about. */
    readonly field?: ProblemField,
  ) {
    super(message);
  }
}

/** globals.css marks these in a form with the same `data-wrong`. */
export type ProblemField = 'screens' | 'when' | 'price' | 'key' | 'products';

export function describeError(cause: unknown, texts: ErrorTexts = {}): string {
  if (cause instanceof InputProblem) return cause.message;
  const status = cause instanceof ApiError ? cause.status : 0;
  const code = cause instanceof ApiError ? cause.code : '';
  return (
    texts[code] ??
    DEFAULTS[code] ??
    texts[status] ??
    DEFAULTS[status] ??
    'Er ging iets mis. Probeer het opnieuw.'
  );
}
