"use client";

/**
 * One bar per day (oldest first), inline SVG, no library (Constitution IV). Height is
 * proportional to the value; a zero day is a 1-px baseline, a day with no value (null)
 * is a gap. Colours come from CSS tokens so light and dark themes both work. Each bar has
 * a native tooltip with its day and value.
 */
export function Sparkline({
  daily,
  dayStarts,
  timeZone,
  label,
  format = (v) => String(v),
}: {
  daily: (number | null)[];
  dayStarts?: string[];
  /** The zone the days are local to (the server's); the browser's when not given. */
  timeZone?: string;
  label: string;
  format?: (v: number) => string;
}) {
  const W = 120;
  const H = 32;
  const n = Math.max(1, daily.length);
  const gap = n > 60 ? 0.5 : n > 20 ? 1 : 2;
  const barW = Math.max(0.5, (W - gap * (n - 1)) / n);
  const values = daily.filter((v): v is number => v !== null);
  const max = Math.max(0, ...values);
  const total = values.reduce((s, v) => s + v, 0);
  const peakIndex = max > 0 ? daily.indexOf(max) : -1;
  const dayLabel = (i: number) =>
    dayStarts?.[i] ? new Date(dayStarts[i]).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone }) : `Day ${i + 1}`;
  const summary = values.length
    ? `${label}, ${n} days: total ${format(total)}${max > 0 ? `, peak ${format(max)} on ${dayLabel(peakIndex)}` : ""}`
    : `${label}, ${n} days: no data`;

  return (
    <svg className="sm-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={summary}>
      <line className="sm-spark-base" x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} />
      {daily.map((v, i) => {
        if (v === null) return null;
        const h = max > 0 && v > 0 ? Math.max(1.5, (v / max) * (H - 2)) : 1;
        const x = i * (barW + gap);
        return (
          <rect key={i} className={v > 0 ? "sm-spark-bar" : "sm-spark-zero"} x={x} y={H - h} width={barW} height={h} rx={Math.min(1.5, barW / 2)}>
            <title>{`${dayLabel(i)}: ${format(v)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}
