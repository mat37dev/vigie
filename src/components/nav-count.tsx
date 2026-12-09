/**
 * A small number beside a header link, such as the sheets waiting for a review. The digits are hidden from
 * screen readers, which read `label` instead ("2 sheets to review"). Nothing is shown for zero.
 */
export function NavCount({ count, label }: { count: number; label: string }) {
  if (count <= 0) {
    return null;
  }
  return (
    <>
      <span
        data-nav-count
        aria-hidden="true"
        className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-ink px-1.5 text-[0.8125rem] leading-5 font-bold text-paper tabular-nums"
      >
        {count}
      </span>
      <span className="sr-only">, {label}</span>
    </>
  );
}
