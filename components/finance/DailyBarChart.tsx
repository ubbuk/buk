"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatAxisShort, formatAxisValue } from "@/lib/money-short";
import { money } from "./FinanceShell";

export interface BarSeries {
  key: string;
  label: string;
  /** CSS өнгө, жишээ нь "rgb(var(--color-accent))" */
  color: string;
}

type Point = { date: string } & Record<string, number | string>;

const H = 230;
const PAD = { top: 14, right: 8, bottom: 26, left: 72 };
/** Нарийн (утас) дэлгэц: тэнхлэгийн шошго богино, зүүн зай бага */
const NARROW = 520;
const PAD_NARROW_LEFT = 38;

/** Тэнхлэгийн дээд хязгаар: хамгийн өндөр баганыг ЗААВАЛ багтаана (v ≤ niceMax(v)). */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
}

const compact = formatAxisValue; // «40 тэрбум», «250 сая» (өмнө нь «40B»)

/** Алтан (accent) цуваа нь алтан градиент, бусад нь өөрийн өнгөний градиент */
const isGold = (color: string) => color.includes("--color-accent");

/**
 * Багана график (inline SVG, «Navy Gold» загвар): алтан градиент багана, hover tooltip (огноо, дүн, заавал биш баримтын тоо).
 * Нэг буюу хоёр цуваа.
 */
export function DailyBarChart({
  data,
  series,
  label = (date) => date.slice(8),
  unit = "өдрөөр",
  countKey,
  countLabel = "Баримт",
  tooltipTitle = (date) => date,
  valueFormat = money,
  axisFormat,
  highlightDate,
  stacked = false,
}: {
  data: Point[];
  series: BarSeries[];
  /** x тэнхлэгийн шошго: өдрөөр "2026-11-05" -> "05"; сараар `(d) => d.slice(5)` */
  label?: (date: string) => string;
  unit?: string;
  /** tooltip-д харуулах тооны талбар (жишээ нь баримтын тоо) */
  countKey?: string;
  countLabel?: string;
  tooltipTitle?: (date: string) => string;
  /** tooltip-ийн утга (анхдагч нь төгрөг); тоо хэмжээний графикт нэгжтэй нь */
  valueFormat?: (v: number) => string;
  /** y тэнхлэгийн шошго (анхдагч нь «сая», «тэрбум») */
  axisFormat?: (v: number) => string;
  /** онцлох өдөр (жишээ нь өнөөдөр): алтан дэвсгэр, тод шошго */
  highlightDate?: string;
  /** цувааг давхарлан (stack) зурна: өдөр бүр нэг багана, цуваа бүр өөрийн өнгөөр. Өнгө нь бүтэн CSS өнгө (hex) байх ёстой */
  stacked?: boolean;
}) {
  const gid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  // Card-ийн өргөнийг дүүргэнэ; өдөр олонтой, нарийн дэлгэц дээр гүйлгэнэ
  const perBar = stacked ? 1 : series.length;
  const narrow = boxW > 0 && boxW < NARROW;
  const padLeft = narrow ? PAD_NARROW_LEFT : PAD.left;
  const axis = axisFormat ?? (narrow ? formatAxisShort : compact);
  // нарийн дэлгэцэд график өргөнөөрөө багтана (сар бүр ≥ 12px); өдөр олонтой үед л гүйлгэнэ
  const minSlot = narrow ? 12 : perBar * 8 + 6;
  const W = Math.max(boxW, data.length * minSlot + padLeft + PAD.right, narrow ? 0 : 320);
  const plotW = W - padLeft - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const max = niceMax(Math.max(0, ...(stacked ? data.map((d) => series.reduce((sum, s) => sum + (Number(d[s.key]) || 0), 0)) : data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0)))));
  const slot = plotW / Math.max(data.length, 1);
  const barW = Math.min(stacked ? 22 : 18, (slot - 4) / perBar);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const h = hover != null ? data[hover] : null;

  return (
    <div className="space-y-2">
      {series.length > 1 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}
      <div ref={box} className="relative overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block" role="img" aria-label={series.map((s) => s.label).join(", ") + " " + unit} onMouseLeave={() => setHover(null)}>
          <defs>
            {series.map((s, si) => (
              <linearGradient key={s.key} id={`${gid}-g${si}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={isGold(s.color) ? "var(--ng-gold-soft)" : s.color} />
                <stop offset="1" stopColor={isGold(s.color) ? "#f5b523" : s.color} stopOpacity={isGold(s.color) ? 0.78 : 0.55} />
              </linearGradient>
            ))}
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padLeft} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="rgb(var(--ng-line-rgb)/0.18)" strokeWidth={1} strokeDasharray={t === 0 ? undefined : "3 5"} />
              <text x={padLeft - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="rgb(var(--color-text-muted))">
                {axis(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x0 = padLeft + i * slot + (slot - barW * perBar) / 2;
            let cum = 0;
            return (
              <g key={d.date} onMouseEnter={() => setHover(i)}>
                {highlightDate === d.date && <rect x={padLeft + i * slot} y={PAD.top} width={slot} height={plotH} rx={4} fill="rgb(var(--ng-gold2-rgb)/0.12)" stroke="rgb(var(--ng-gold-rgb)/0.55)" strokeWidth={1} />}
                {hover === i && <rect x={padLeft + i * slot} y={PAD.top} width={slot} height={plotH} fill="rgb(var(--ng-line-rgb)/0.1)" />}
                {series.map((s, k) => {
                  const v = Number(d[s.key]) || 0;
                  const base = stacked ? cum : 0;
                  if (stacked) cum += v;
                  const top = y(Math.max(base + v, 0));
                  const hgt = Math.max(0, y(Math.max(base, 0)) - top);
                  if (stacked && hgt <= 0) return null;
                  return (
                    <rect
                      key={s.key}
                      x={x0 + (stacked ? 0 : k * barW)}
                      y={top}
                      width={Math.max(barW - 1, 1)}
                      height={hgt}
                      rx={Math.min(3, barW / 2)}
                      fill={stacked ? s.color : `url(#${gid}-g${k})`}
                      style={hover === i && isGold(s.color) ? { filter: "drop-shadow(0 0 6px rgb(var(--ng-gold2-rgb)/0.7))" } : undefined}
                    />
                  );
                })}
                <rect x={padLeft + i * slot} y={PAD.top} width={slot} height={plotH} fill="transparent" />
                {(data.length <= 16 || i % Math.ceil(data.length / 16) === 0) && (
                  <text x={padLeft + i * slot + slot / 2} y={H - 7} textAnchor="middle" fontSize={11} fontWeight={highlightDate === d.date ? 700 : 400} fill={highlightDate === d.date ? "var(--ng-gold-soft)" : "rgb(var(--color-text-muted))"}>
                    {label(d.date)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {h && hover != null && (
          <div
            className="pointer-events-none absolute top-2 z-10 rounded-xl border border-[rgb(var(--ng-gold-rgb)/0.35)] bg-[rgb(var(--ng-tip)/0.95)] px-3 py-2 text-xs shadow-[0_8px_30px_-8px_rgb(var(--ng-line-rgb)/0.7)] backdrop-blur"
            style={{ left: Math.max(0, Math.min(padLeft + hover * slot + slot, W - 190)) }}
          >
            <p className="font-medium text-text">{tooltipTitle(h.date)}</p>
            {series.filter((s) => !stacked || (Number(h[s.key]) || 0) > 0).map((s) => (
              <p key={s.key} className="mt-1 flex items-center gap-1.5 text-text-muted">
                <span className="size-2 rounded-sm" style={{ background: isGold(s.color) ? "#f5b523" : s.color }} />
                {s.label}: <span className="ng-num font-semibold text-text">{valueFormat(Number(h[s.key]) || 0)}</span>
              </p>
            ))}
            {stacked && series.length > 1 && (
              <p className="mt-1.5 border-t border-border/60 pt-1 text-text-muted">
                Нийт: <span className="ng-num font-semibold text-text">{valueFormat(series.reduce((sum, s) => sum + (Number(h[s.key]) || 0), 0))}</span>
              </p>
            )}
            {countKey && h[countKey] != null && (
              <p className="mt-1 text-text-muted">
                {countLabel}: <span className="ng-num font-semibold text-text">{Number(h[countKey]) || 0}</span>
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
