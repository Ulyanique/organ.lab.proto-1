import { memo } from "react";

function Legend({
  color,
  w,
  dash,
  label,
}: {
  color: string;
  w: number;
  dash?: string;
  label: string;
}) {
  return (
    <span className="flex items-center gap-2">
      <svg width="22" height="6" aria-hidden="true">
        <line
          x1="0"
          y1="3"
          x2="22"
          y2="3"
          stroke={color}
          strokeWidth={w}
          strokeDasharray={dash}
        />
      </svg>
      {label}
    </span>
  );
}

/** Footer: cable legend and interaction hints. Static — memoised, renders once. */
export const Footer = memo(function Footer() {
  return (
    <footer className="flex h-7 shrink-0 items-center gap-6 border-t border-[#1d1d1d] px-4 text-[9px] tracking-[0.16em] text-[#5a5a5a]">
      <Legend color="#f2f2f2" w={1.6} label="ЗВУК" />
      <Legend color="#9c9c9c" w={1} label="НОТЫ" />
      <Legend dash="2 3" color="#7a7a7a" w={1} label="ГАММА" />
      <span className="ml-auto hidden truncate md:block">
        ВЫХОД → ВХОД: ПЕРЕТАЩИТЬ · КАБЕЛЬ: КЛИК — УДАЛИТЬ · КОЛЕСО: МАСШТАБ · ПРОБЕЛ:
        ПУСК/СТОП
      </span>
    </footer>
  );
});
