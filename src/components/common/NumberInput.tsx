// ============================================================
// NumberInput — ô nhập số chỉ áp dụng khi Enter hoặc rời ô
// ============================================================
// Bản cũ áp dụng ngay từng phím gõ + format lại `toFixed(1)` => gõ "4.5" bị nhảy thành "4.0",
// gõ "12" bị áp dụng 1 cm trước, mỗi phím tạo 1 bước hoàn tác.

import { useEffect, useRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number;
  /** Số chữ số thập phân khi hiển thị */
  decimals?: number;
  onCommit: (value: number) => void;
};

export function NumberInput({ value, decimals = 1, onCommit, min, max, ...rest }: Props) {
  const fmt = (v: number) => (Number.isFinite(v) ? Number(v.toFixed(decimals)).toString() : '');
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimals]);

  const commit = () => {
    const v = parseFloat(text.replace(',', '.'));
    const lo = min !== undefined ? Number(min) : -Infinity;
    const hi = max !== undefined ? Number(max) : Infinity;
    if (!Number.isFinite(v) || v < lo || v > hi) {
      setText(fmt(value));
      return;
    }
    if (Math.abs(v - Number(fmt(value))) > 1e-9) onCommit(v);
    else setText(fmt(value));
  };

  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      value={text}
      onFocus={(e) => {
        focused.current = true;
        e.target.select();
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(fmt(value));
          focused.current = false;
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}
