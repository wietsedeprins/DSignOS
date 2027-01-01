import type { WebsiteOrigins, WebsiteParts } from '@dsignos/contracts';
import { type ReactNode, useState } from 'react';
import { count, share } from '../../lib/website';

interface TableProps {
  title: string;
  head: string;
  name?: (value: string) => string;
}

const same = (value: string) => value;
/** Longer lists stay short until somebody asks for the rest. */
const SHOWN = 10;

export function Origins({
  title,
  head,
  origins,
  name = same,
  unit = 'Bezoeken',
  children,
}: TableProps & { origins: WebsiteOrigins; unit?: string; children?: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {origins.length === 0 ? (
        <p>{children ?? 'Nog niets geteld.'}</p>
      ) : (
        <Table
          title={title}
          heads={[head, unit, 'Deel', 'Kliks demo']}
          rows={origins.map(({ value, count: visits, demos }) => [
            name(value),
            count(visits),
            share(visits, sumOf(origins)),
            count(demos),
          ])}
        />
      )}
    </section>
  );
}

export function Parts({ title, head, parts, name = same }: TableProps & { parts: WebsiteParts }) {
  return (
    <section>
      <h3>{title}</h3>
      {sumOf(parts) === 0 ? (
        <p>Nog niets geteld.</p>
      ) : (
        <Table
          title={title}
          heads={[head, 'Aantal', 'Deel']}
          rows={parts.map((part) => [
            name(part.value),
            count(part.count),
            share(part.count, sumOf(parts)),
          ])}
        />
      )}
    </section>
  );
}

const sumOf = (parts: { count: number }[]) => parts.reduce((sum, part) => sum + part.count, 0);

export function Table({
  title,
  heads,
  rows,
}: {
  title: string;
  heads: string[];
  rows: string[][];
}) {
  const [all, setAll] = useState(false);
  return (
    <>
      <div className="scroll">
        <table aria-label={title}>
          <thead>
            <tr>
              {heads.map((head) => (
                <th key={head} scope="col">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, all ? undefined : SHOWN).map((cells) => (
              <tr key={cells[0]}>
                {cells.map((cell, index) => (
                  <td key={heads[index]}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > SHOWN && !all && (
        <button type="button" className="secondary" onClick={() => setAll(true)}>
          Toon alle {rows.length}
        </button>
      )}
    </>
  );
}
