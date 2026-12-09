/**
 * The language of a text written in another language than the page, as a short code such as "EN". Screen
 * readers read `label` instead ("Summary in English").
 */
export function LangBadge({ code, label }: { code: string; label: string }) {
  return (
    <span
      data-lang-badge
      title={label}
      className="inline-flex shrink-0 items-center rounded border border-line-strong px-1.5 text-[0.75rem] leading-5 font-bold tracking-wide text-muted"
    >
      <span aria-hidden="true">{code}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
