"use client";

import { useState } from "react";

const full = new Intl.NumberFormat("pt-BR");
const dayLabel = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${Number(d)}/${Number(m)}`;
};

/** Barras por dia, com dica ao passar o mouse (ou tocar). Uma série só, uma cor. */
export function DailyBars({ points, unit }: { points: { date: string; value: number }[]; unit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return <p className="py-10 text-center text-[13px] text-fg-3">Sem dados no período.</p>;

  const max = Math.max(1, ...points.map((p) => p.value));
  const active = hover == null ? null : points[hover];
  const total = points.reduce((s, p) => s + p.value, 0);
  const tickEvery = points.length > 14 ? 5 : 1;

  return (
    <div>
      <div className="mb-3 flex h-10 items-end justify-between gap-3">
        <div>
          <p className="text-[22px] font-semibold tabular-nums leading-none">
            {full.format(active ? active.value : total)}
          </p>
          <p className="mt-1 text-[12px] text-fg-3">{active ? `${unit} em ${dayLabel(active.date)}` : `${unit} no período`}</p>
        </div>
      </div>
      <div className="relative flex h-[150px] items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
        {/* linhas de grade discretas */}
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
          {[0, 1, 2].map((i) => (
            <div key={i} className="border-t border-line" />
          ))}
        </div>
        {points.map((p, i) => (
          <button
            type="button"
            key={p.date}
            className="relative flex h-full flex-1 items-end"
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onClick={() => setHover(i)}
            aria-label={`${dayLabel(p.date)}: ${full.format(p.value)} ${unit}`}
          >
            <span
              className="block w-full rounded-t-[4px] transition-opacity"
              style={{
                height: `${Math.max(p.value > 0 ? 2 : 0, (p.value / max) * 100)}%`,
                background: "var(--info)",
                opacity: hover == null || hover === i ? 1 : 0.45,
              }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[2px] text-[11px] text-fg-3 tabular-nums">
        {points.map((p, i) => (
          <span key={p.date} className="flex-1 text-center">
            {i % tickEvery === 0 ? dayLabel(p.date) : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
