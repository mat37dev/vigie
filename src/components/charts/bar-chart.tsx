import Link from "next/link";

/*
 * The charts of the public pages are drawn on the server as SVG, without a chart library: a handful of simple
 * shapes. One hue per chart (the link colour, which follows the dark theme), the value written on every bar, and
 * a title that says what the chart shows. Each bar has its label and value as a tooltip. The shapes say nothing to a
 * screen reader, so every chart is followed by its values as a list only screen readers read; the bars that are
 * links say theirs themselves.
 */

export type Bar = {
  label: string;
  value: number;
  /** The label screen readers hear when the written one is shortened or left out, such as every other day. */
  srLabel?: string;
  /** Where the bar leads, in a horizontal chart: a path, and the name of the link, which says the value too. */
  link?: { href: string; label: string };
};

export type BarChartProps = {
  bars: Bar[];
  orientation: "vertical" | "horizontal";
  /** What the chart shows, such as "Items per day, 8 to 14 December". */
  title: string;
  /** What a bar says in full, in its tooltip and to screen readers: "9 Dec: 12" by default. */
  valueText?: (label: string, value: number) => string;
};

/** What the drawings get: the bars with their text in full. */
type DrawingProps = { bars: Array<Bar & { text: string }>; title: string };

const FILL = "var(--color-link)";
const TEXT = "var(--color-ink)";
const MUTED = "var(--color-muted)";

/** The largest value, at least 1, so that a chart of zeros draws flat bars instead of dividing by zero. */
function scaleOf(bars: readonly Bar[]): number {
  return Math.max(1, ...bars.map((bar) => bar.value));
}

export function BarChart({ bars: given, orientation, title, valueText = (label, value) => `${label}: ${value}` }: BarChartProps) {
  const bars = given.map((bar) => ({ ...bar, text: valueText(bar.srLabel ?? bar.label, bar.value) }));
  if (orientation === "vertical") {
    return (
      <>
        {bars.length <= BARS_PER_ROW ? <SingleRow bars={bars} title={title} /> : <StackedRows bars={bars} title={title} />}
        <ChartValues items={bars.map((bar) => bar.text)} />
      </>
    );
  }
  return (
    <>
      <HorizontalBars bars={bars} title={title} />
      {bars.some((bar) => bar.link) ? null : <ChartValues items={bars.map((bar) => bar.text)} />}
    </>
  );
}

/** The values of a chart as text, for screen readers only. */
export function ChartValues({ items }: { items: string[] }) {
  return (
    <ul data-chart-values className="sr-only">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

/** About how wide a label is at the 12-unit font size, in units of the drawing. */
const LABEL_UNIT = 7;

/** The most bars shown side by side with a readable value on each, on a phone as in a column of a wide screen. */
const BARS_PER_ROW = 10;

/** The space of a bar, empty or not: it answers the pointer where the bar is too small to. */
function HitArea(props: { x: number | string; y: number; width: number | string; height: number }) {
  return <rect data-hit {...props} fill="none" pointerEvents="all" />;
}

/**
 * More than ten bars, in rows of ten, one under the other and on the same scale: scaling a single row down to its
 * column would leave its text a few pixels high. The drawing has no `viewBox`: widths are
 * percentages and everything else is in pixels, so the text keeps its size whatever the width.
 */
function StackedRows({ bars, title }: DrawingProps) {
  const slot = 100 / BARS_PER_ROW;
  const barWidth = 6.5;
  const plot = 64;
  const top = 18;
  const row = top + plot + 26;
  const max = scaleOf(bars);
  const rows = Math.ceil(bars.length / BARS_PER_ROW);

  return (
    <svg role="img" data-drawing="rows" width="100%" height={rows * row} className="block overflow-visible">
      <title>{title}</title>
      {Array.from({ length: rows }, (_, index) => (
        <line key={index} x1="0%" x2="100%" y1={index * row + top + plot} y2={index * row + top + plot} stroke="var(--color-line-strong)" strokeWidth={1} />
      ))}
      {bars.map((bar, index) => {
        const column = index % BARS_PER_ROW;
        const base = Math.floor(index / BARS_PER_ROW) * row + top + plot;
        const barHeight = Math.round((bar.value / max) * plot);
        const x = column * slot + (slot - barWidth) / 2;
        const center = column * slot + slot / 2;
        // A label is wider than its bar: at both ends of a row it lines up with the bar, to stay in the drawing.
        const [labelX, anchor] =
          column === 0 ? [x, "start" as const] : column === BARS_PER_ROW - 1 ? [x + barWidth, "end" as const] : [center, "middle" as const];
        return (
          <g key={`${bar.label}-${index}`}>
            <title>{bar.text}</title>
            <HitArea x={`${column * slot}%`} y={base - plot - top} width={`${slot}%`} height={row} />
            <rect data-value={bar.value} x={`${x}%`} y={base - barHeight} width={`${barWidth}%`} height={barHeight} rx={2} fill={FILL} />
            <text x={`${center}%`} y={base - barHeight - 4} textAnchor="middle" fontSize={12} fill={TEXT}>
              {bar.value}
            </text>
            <text x={`${labelX}%`} y={base + 15} textAnchor={anchor} fontSize={12} fill={MUTED}>
              {bar.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function SingleRow({ bars, title }: DrawingProps) {
  const slot = 40;
  const barWidth = 26;
  const plot = 100;
  const top = 18;
  const height = top + plot + 20;
  const width = Math.max(slot, bars.length * slot);
  const max = scaleOf(bars);

  return (
    <svg role="img" viewBox={`0 0 ${width} ${height}`} className="block h-auto w-full" preserveAspectRatio="xMidYMid meet">
      <title>{title}</title>
      <line x1={0} x2={width} y1={top + plot} y2={top + plot} stroke="var(--color-line-strong)" strokeWidth={1} />
      {bars.map((bar, index) => {
        const barHeight = Math.round((bar.value / max) * plot);
        const x = index * slot + (slot - barWidth) / 2;
        const center = index * slot + slot / 2;
        return (
          <g key={`${bar.label}-${index}`}>
            <title>{bar.text}</title>
            <HitArea x={index * slot} y={0} width={slot} height={height} />
            <rect data-value={bar.value} x={x} y={top + plot - barHeight} width={barWidth} height={barHeight} rx={2} fill={FILL} />
            <text x={center} y={top + plot - barHeight - 4} textAnchor="middle" fontSize={11} fill={TEXT}>
              {bar.value}
            </text>
            <text x={center} y={height - 5} textAnchor="middle" fontSize={10} fill={MUTED}>
              {bar.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/**
 * One bar per line. When the bars are links the drawing is a group, since an image hides what it holds from screen
 * readers; the name of each link then says its value.
 */
function HorizontalBars({ bars, title }: DrawingProps) {
  const linked = bars.some((bar) => bar.link);
  const row = linked ? 30 : 26;
  // The label column fits the longest label, so a long axis name never runs over its bar; the drawing grows wider
  // instead and is scaled down to the space it has.
  const labelWidth = Math.max(60, ...bars.map((bar) => bar.label.length * LABEL_UNIT)) + 8;
  const valueWidth = 36;
  const track = 200;
  const width = labelWidth + track + valueWidth;
  const height = Math.max(row, bars.length * row);
  const max = scaleOf(bars);

  return (
    <svg
      {...(linked ? { role: "group", "aria-label": title } : { role: "img" })}
      viewBox={`0 0 ${width} ${height}`}
      className="block h-auto w-full overflow-visible"
    >
      {linked ? null : <title>{title}</title>}
      {bars.map((bar, index) => {
        const y = index * row + (row - 26) / 2;
        const barWidth = Math.round((bar.value / max) * track);
        const drawing = (
          <g key={`${bar.label}-${index}`}>
            <title>{bar.text}</title>
            <HitArea x={0} y={index * row} width={width} height={row} />
            <text x={0} y={y + 17} fontSize={12} fill={bar.link ? FILL : TEXT} className={bar.link && "underline group-hover:no-underline"}>
              {bar.label}
            </text>
            <rect data-value={bar.value} x={labelWidth} y={y + 6} width={barWidth} height={14} rx={2} fill={FILL} />
            <text x={labelWidth + barWidth + 6} y={y + 17} fontSize={12} fill={TEXT}>
              {bar.value}
            </text>
          </g>
        );
        return bar.link ? (
          <Link key={bar.link.href} href={bar.link.href} aria-label={bar.link.label} className="group">
            {drawing}
          </Link>
        ) : (
          drawing
        );
      })}
    </svg>
  );
}
