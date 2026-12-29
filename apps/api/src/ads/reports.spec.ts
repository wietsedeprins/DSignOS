import { expect, it } from 'vitest';
import { toCsv } from './reports.service.js';

it('writes a file that a spreadsheet opens without running anything from it', () => {
  const rows = [
    ['Campagne', 'Weergaven'],
    ['=HYPERLINK("http://x")', 12],
    ['Zomer; "nu"', -1],
  ];
  expect(toCsv(rows)).toBe(
    '\uFEFFCampagne;Weergaven\r\n"\'=HYPERLINK(""http://x"")";12\r\n"Zomer; ""nu""";-1\r\n',
  );
});
