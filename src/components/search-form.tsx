import { SEARCH_MAX_LENGTH } from "@/inbox/search";
import { button, textInput } from "./ui";

/**
 * The search field of a list: a plain GET form, so the search lands in the address with the other filters,
 * which ride along as hidden fields. A new search starts again at page 1.
 */
export function SearchForm({
  action,
  hidden,
  value,
  labels,
}: {
  action: string;
  hidden: Record<string, string | undefined>;
  value: string | undefined;
  labels: { label: string; submit: string };
}) {
  return (
    <form method="get" action={action} role="search" className="mb-3 flex flex-wrap items-end gap-2">
      {Object.entries(hidden).map(([name, hiddenValue]) =>
        hiddenValue ? <input key={name} type="hidden" name={name} value={hiddenValue} /> : null,
      )}
      <label className="flex min-w-0 flex-1 basis-64 flex-col gap-1 text-sm font-bold">
        {labels.label}
        <input type="search" name="q" defaultValue={value ?? ""} maxLength={SEARCH_MAX_LENGTH} className={textInput} />
      </label>
      <button type="submit" className={button}>
        {labels.submit}
      </button>
    </form>
  );
}
