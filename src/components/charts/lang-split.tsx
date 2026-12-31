import type { LangSplit as LangSplitData } from "@/stats/queries";
import { ChartValues } from "./bar-chart";

export type LangSplitProps = {
  langs: LangSplitData;
  labels: { fr: string; en: string; collected: string; kept: string };
  /** Such as "French 25 %", in the page's own way of writing a percentage. */
  shareLabel: (lang: string, percent: number) => string;
  /** What a bar says in full, in the tooltips and to screen readers: "Collected: French 25 %" by default. */
  rowText?: (label: string, shares: string) => string;
  title: string;
};

/** Units of the drawing left empty between the two parts of a bar. */
const GAP = 3;

/** A whole number percentage; 0 for an empty total. */
function percent(part: number, total: number): number {
  return total === 0 ? 0 : Math.round((part / total) * 100);
}

/**
 * The share of French and English among the collected and the kept items: two bars cut in two, the French part
 * in the link colour and the English part in the muted colour, each part named with its percentage. The two colours
 * are about as light as each other, so a gap keeps the parts apart for readers who do not tell the hues apart.
 * Without any item, the bar is an empty track in the line colour.
 */
export function LangSplit({ langs, labels, shareLabel, rowText = (label, shares) => `${label}: ${shares}`, title }: LangSplitProps) {
  const rows = [
    { label: labels.collected, ...langs.collected },
    { label: labels.kept, ...langs.kept },
  ];
  const width = 320;
  const labelWidth = 90;
  const track = width - labelWidth;
  const row = 44;

  const shares = rows.map((entry) => {
    const fr = percent(entry.fr, entry.fr + entry.en);
    const en = entry.fr + entry.en === 0 ? 0 : 100 - fr;
    return rowText(entry.label, `${shareLabel(labels.fr, fr)}, ${shareLabel(labels.en, en)}`);
  });

  return (
    <>
      <svg role="img" viewBox={`0 0 ${width} ${rows.length * row}`} className="block h-auto w-full">
        <title>{title}</title>
        {rows.map((entry, index) => {
          const y = index * row;
          const fr = percent(entry.fr, entry.fr + entry.en);
          const en = entry.fr + entry.en === 0 ? 0 : 100 - fr;
          const gap = fr > 0 && en > 0 ? GAP : 0;
          const frWidth = Math.round((fr / 100) * (track - gap));
          const enWidth = track - gap - frWidth;
          return (
            <g key={entry.label}>
              <text x={0} y={y + 17} fontSize={12} fill="var(--color-ink)">
                {entry.label}
              </text>
              <rect x={labelWidth} y={y + 6} width={frWidth} height={14} fill="var(--color-link)">
                <title>{rowText(entry.label, shareLabel(labels.fr, fr))}</title>
              </rect>
              <rect x={labelWidth + frWidth + gap} y={y + 6} width={enWidth} height={14} fill={en > 0 ? "var(--color-muted)" : "var(--color-line)"}>
                <title>{rowText(entry.label, shareLabel(labels.en, en))}</title>
              </rect>
              <text x={labelWidth} y={y + 36} fontSize={11} fill="var(--color-muted)">
                {shareLabel(labels.fr, fr)} · {shareLabel(labels.en, en)}
              </text>
            </g>
          );
        })}
      </svg>
      <ChartValues items={shares} />
    </>
  );
}
