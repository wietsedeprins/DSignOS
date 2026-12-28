import { expect, it } from 'vitest';
import { ApiError } from './api';
import { describeError } from './errors';

it('prefers the text of the screen, then the default, and never shows English', () => {
  const conflict = new ApiError(409, 'Already a member.');
  expect(describeError(conflict, { 409: 'Al lid.' })).toBe('Al lid.');
  expect(describeError(new ApiError(403, 'No.'))).toBe('Je hebt hier geen toegang toe.');
  expect(describeError(conflict)).toBe('Er ging iets mis. Probeer het opnieuw.');
  expect(describeError(new TypeError('fetch failed'))).toBe(
    'Er ging iets mis. Probeer het opnieuw.',
  );
});
