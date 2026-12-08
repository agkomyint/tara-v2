"use client";

import { cn } from "@/lib/utils";
import type { Candle, Line } from "@/lib/markets/client";

const UP = "text-emerald-600 dark:text-emerald-400";
const DOWN = "text-red-600 dark:text-red-400";

type Drawn = { points: Line; className: string; dashed?: boolean };

/** Lines (and optional candles, a shaded band, guide lines) on one shared scale. Plain SVG: nothing to load. */
export function Plot({ lines = [], candles, band, guides, height = 128, label }: {
  lines?: Drawn[]; candles?: Candle[]; band?: [Line, Line]; guides?: number[]; height?: number; label: string;
}) {
  const w = 320, h = height, pad = 3;
  const times: number[] = [], prices: number[] = [];
  for (const { points } of lines) for (const [t, v] of points) if (v != null) { times.push(t); prices.push(v); }
  for (const line of band ?? []) for (const [t, v] of line) if (v != null) { times.push(t); prices.push(v); }
  for (const [t, o, hi, lo, c] of candles ?? []) { times.push(t); prices.push(o, hi, lo, c); }
  for (const guide of guides ?? []) prices.push(guide);
  if (times.length < 2) return null;
  const t0 = Math.min(...times), t1 = Math.max(...times), lo = Math.min(...prices), hi = Math.max(...prices);
  const x = (t: number) => (t1 === t0 ? w / 2 : ((t - t0) / (t1 - t0)) * (w - 2 * pad) + pad);
  const y = (v: number) => h - pad - ((v - lo) / (hi - lo || 1)) * (h - 2 * pad);
  const path = (points: Line) => points.filter((point): point is [number, number] => point[1] != null).map(([t, v], at) => `${at ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const wide = candles?.length ? Math.max(1.5, Math.min(10, ((w - 2 * pad) / candles.length) * 0.7)) : 0;
  const shade = band ? [...band[0].filter((p): p is [number, number] => p[1] != null), ...[...band[1]].reverse().filter((p): p is [number, number] => p[1] != null)] : [];
  return <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
    {guides?.map((guide) => <line key={guide} x1={0} x2={w} y1={y(guide)} y2={y(guide)} stroke="currentColor" strokeOpacity={0.25} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" className="text-muted-foreground" />)}
    {shade.length ? <path d={`${shade.map(([t, v], at) => `${at ? "L" : "M"}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join("")}Z`} fill="currentColor" fillOpacity={0.08} className="text-muted-foreground" /> : null}
    {candles?.map(([t, o, high, low, c]) => <g key={t} className={c >= o ? UP : DOWN} stroke="currentColor" fill="currentColor">
      <line x1={x(t)} x2={x(t)} y1={y(high)} y2={y(low)} strokeWidth={1} vectorEffect="non-scaling-stroke" />
      <rect x={x(t) - wide / 2} width={wide} y={Math.min(y(o), y(c))} height={Math.max(1, Math.abs(y(o) - y(c)))} stroke="none" />
    </g>)}
    {lines.map(({ points, className, dashed }, at) => <path key={at} d={path(points)} fill="none" stroke="currentColor" strokeWidth={1.75} strokeDasharray={dashed ? "4 3" : undefined} vectorEffect="non-scaling-stroke" className={className} />)}
  </svg>;
}

/** Histogram bars around zero, for MACD. */
export function Bars({ points, label, height = 56 }: { points: Line; label: string; height?: number }) {
  const values = points.filter((point): point is [number, number] => point[1] != null);
  if (values.length < 2) return null;
  const w = 320, big = Math.max(...values.map(([, v]) => Math.abs(v))) || 1, mid = height / 2, width = Math.max(1, (w / values.length) * 0.7);
  return <svg role="img" aria-label={label} viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
    {values.map(([t, v], at) => {
      const size = (Math.abs(v) / big) * (mid - 2);
      return <rect key={t} x={(at / (values.length - 1)) * (w - width)} width={width} y={v >= 0 ? mid - size : mid} height={Math.max(0.5, size)} fill="currentColor" fillOpacity={0.55} className={cn(v >= 0 ? UP : DOWN)} />;
    })}
  </svg>;
}
