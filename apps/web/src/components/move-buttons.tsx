interface Props {
  name: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (to: number) => void;
}

export function MoveButtons({ name, index, count, disabled = false, onMove }: Props) {
  return (
    <span className="actions compact">
      <button
        type="button"
        className="secondary"
        aria-label={`${name} omhoog`}
        disabled={disabled || index === 0}
        onClick={() => onMove(index - 1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="secondary"
        aria-label={`${name} omlaag`}
        disabled={disabled || index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        ↓
      </button>
    </span>
  );
}
