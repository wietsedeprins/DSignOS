'use client';

import { MediaPicker } from './media-picker';
import { MediaThumbnail } from './media-thumbnail';
import { MoveButtons } from './move-buttons';
import { useMedia } from './media-data';

interface Props {
  kind: 'image' | 'audio';
  value: string[];
  max: number;
  label: string;
  /** Shown while nothing is chosen. */
  empty: string;
  onChange: (ids: string[]) => void;
}

/** Files in an order, with a way to add more. */
export function MediaList({ kind, value, max, label, empty, onChange }: Props) {
  const media = useMedia(value);
  return (
    <>
      {value.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <ol className="tracks" aria-label={label}>
          {value.map((id, index) => {
            const file = media?.get(id);
            const name = file?.name ?? (media ? 'Onbekend bestand' : '…');
            return (
              <li key={id} data-kind={kind}>
                {kind === 'image' && file && <MediaThumbnail media={file} />}
                <span className="file">{name}</span>
                <MoveButtons
                  {...{ name, index, count: value.length }}
                  onMove={(to) => {
                    const next = [...value];
                    next.splice(to, 0, ...next.splice(index, 1));
                    onChange(next);
                  }}
                />
                <button
                  type="button"
                  className="danger"
                  aria-label={`${name} uit de lijst halen`}
                  onClick={() => onChange(value.filter((it) => it !== id))}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {value.length < max ? (
        <MediaPicker
          kind={kind}
          onPick={({ id }) => {
            if (!value.includes(id)) onChange([...value, id]);
          }}
        />
      ) : (
        <p>De lijst is vol: meer dan {max} kan niet.</p>
      )}
    </>
  );
}
