import type { Invoice } from '@dsignos/contracts';
import { count, euros } from '../lib/labels';

/** What is on an invoice, folded in under the row or card of that invoice. */
export function InvoiceLines({ lines, subtotalCents, vatCents, totalCents }: Invoice) {
  return (
    <details>
      <summary>Details</summary>
      {lines.length === 0 ? (
        <p>Er staat niets op: er is geen gekoppeld scherm en geen huur.</p>
      ) : (
        <ul className="plain">
          {lines.map((line, index) => (
            <li key={index}>
              {line.description}: {count(line.quantity)} × {euros(line.unitPriceCents)}
            </li>
          ))}
        </ul>
      )}
      <p>
        {euros(subtotalCents)} + {euros(vatCents)} btw = <strong>{euros(totalCents)}</strong>
      </p>
    </details>
  );
}
