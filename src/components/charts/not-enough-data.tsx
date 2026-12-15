/** Stands in for a chart while a pack has fewer days of data than a chart needs to mean something. */
export function NotEnoughData({ text }: { text: string }) {
  return (
    <p data-not-enough className="m-0 rounded-lg border-[1.5px] border-dashed border-line-strong px-4 py-3 text-[0.9375rem] text-muted">
      {text}
    </p>
  );
}
