import { BRUSH_SIZES, BRUSH_TYPES } from "../brushes";
import type { Brush } from "../brushes";

type Props = {
  value: Brush;
  onChange: (brush: Brush) => void;
  disabled?: boolean;
};

/**
 * ペンの種類と太さを選ぶ（書く画面の、枠の上）。選んだペンは、これから書く線にだけ使われる。
 * 太さの見本は、選んでいるペンの太さに合わせた丸で見せる。
 */
export function BrushPicker({ value, onChange, disabled }: Props) {
  return (
    <div className="brush-picker">
      <div role="radiogroup" aria-label="ペンの種類">
        {BRUSH_TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={value.type === t.id}
            title={t.note}
            disabled={disabled}
            onClick={() => onChange({ ...value, type: t.id })}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="radiogroup" aria-label="ペンの太さ">
        {BRUSH_SIZES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={value.size === s.id}
            disabled={disabled}
            onClick={() => onChange({ ...value, size: s.id })}
          >
            {/* 太さの見本（枠の一辺 560px のときの太さに近い丸） */}
            <span className="brush-dot" style={{ width: `${s.ratio * 400}px`, height: `${s.ratio * 400}px` }} />
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}
