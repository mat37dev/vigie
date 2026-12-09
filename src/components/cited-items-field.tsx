"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { button, textButton, textInput } from "./ui";

/** An item a text cites, with what the form shows of it. */
export type CitedFormItem = { id: string; title: string; axis: string | null; retained: boolean };

/** A retained item the form may add to the cited ones. */
export type CitableFormItem = { id: string; title: string; axis: string | null };

export type CitedItemsFieldProps = {
  /** Id of the fieldset, which the error summary links to. */
  id: string;
  legend: string;
  hint: string;
  error?: ReactNode;
  invalid: boolean;
  /** The items cited as saved, in their order; a removed one stays listed, to be put back. */
  items: CitedFormItem[];
  /** The ids to start from, in their order: the saved ones, or those sent back with a refused save. */
  initial: string[];
  /** The items that can be added by searching their title; without it, the list can only be reordered. */
  candidates?: CitableFormItem[];
};

/** How many search results show at once: enough to choose, few enough to stay readable on a phone. */
const MAX_RESULTS = 8;

/** Lower case without accents, so that "regle" finds "Règle". */
function fold(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
}

/** The candidates not cited yet whose title holds every word of the query, in their order (the last kept first). */
export function searchCandidates(candidates: readonly CitableFormItem[], query: string, cited: readonly string[]): CitableFormItem[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return candidates
    .filter((item) => !cited.includes(item.id))
    .filter((item) => words.every((word) => fold(item.title).includes(word)))
    .slice(0, MAX_RESULTS);
}

/**
 * The items a digest or an article cites, sent as `items` in their order: each can be moved up or down,
 * removed and put back. With `candidates`, a search adds any retained item of the pack.
 */
export function CitedItemsField({ id, legend, hint, error, invalid, items, initial, candidates }: CitedItemsFieldProps) {
  const t = useTranslations("CitedItems");
  const searchId = `${id}-search`;
  const [known, setKnown] = useState(() => new Map(items.map((item) => [item.id, item])));
  const [order, setOrder] = useState(() => initial.filter((itemId) => known.has(itemId) || candidates?.some((c) => c.id === itemId)));
  const [query, setQuery] = useState("");
  // An id sent back with a refused save may be a candidate added before it: it is known from the candidates.
  const lookup = (itemId: string): CitedFormItem | undefined => {
    const item = known.get(itemId);
    if (item) {
      return item;
    }
    const candidate = candidates?.find((c) => c.id === itemId);
    return candidate ? { ...candidate, retained: true } : undefined;
  };
  const removed = [...known.values()].filter((item) => !order.includes(item.id));
  const results = candidates ? searchCandidates(candidates, query, order) : [];

  const move = (index: number, by: number) => {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setOrder(next);
  };
  const add = (item: CitableFormItem) => {
    setKnown(new Map(known).set(item.id, { ...item, retained: true }));
    setOrder([...order, item.id]);
  };

  return (
    <fieldset
      id={id}
      tabIndex={-1}
      className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0"
      aria-describedby={[`${id}-hint`, ...(invalid ? [`${id}-error`] : [])].join(" ")}
    >
      <legend className="mb-1.5 p-0 text-[0.9375rem] font-bold">{legend}</legend>
      <p id={`${id}-hint`} className="m-0 text-sm text-muted">
        {hint}
      </p>
      {error}
      {order.map((itemId) => (
        <input key={itemId} type="hidden" name="items" value={itemId} />
      ))}
      {order.length === 0 && removed.length === 0 ? (
        <p className="m-0">{t("noItems")}</p>
      ) : (
        <ol className="m-0 list-none border-t border-line p-0">
          {order.map((itemId, index) => {
            const item = lookup(itemId);
            return item ? (
              <li key={itemId} data-cited={itemId} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5">
                <span aria-hidden="true" className="w-6 text-right text-sm text-muted tabular-nums">
                  {index + 1}.
                </span>
                <CitedText item={item} notRetained={t("notRetained")} />
                <span className="ml-auto flex gap-3">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                    aria-label={t("moveUpItem", { title: item.title })}
                    className={`${textButton} disabled:cursor-default disabled:opacity-40`}
                  >
                    {t("moveUp")}
                  </button>
                  <button
                    type="button"
                    disabled={index === order.length - 1}
                    onClick={() => move(index, 1)}
                    aria-label={t("moveDownItem", { title: item.title })}
                    className={`${textButton} disabled:cursor-default disabled:opacity-40`}
                  >
                    {t("moveDown")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrder(order.filter((other) => other !== itemId))}
                    aria-label={t("removeItem", { title: item.title })}
                    className={textButton}
                  >
                    {t("remove")}
                  </button>
                </span>
              </li>
            ) : null;
          })}
          {removed.map((item) => (
            <li key={item.id} data-removed={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2.5 text-muted">
              <span className="w-6" />
              <span className="min-w-0 flex-1 line-through wrap-anywhere">{item.title}</span>
              <span className="text-sm">{t("removed")}</span>
              <button
                type="button"
                onClick={() => setOrder([...order, item.id])}
                aria-label={t("restoreItem", { title: item.title })}
                className={textButton}
              >
                {t("restore")}
              </button>
            </li>
          ))}
        </ol>
      )}

      {candidates ? (
        <div data-cite-search className="mt-3 flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-4 max-sm:p-3">
          <label htmlFor={searchId} className="text-[0.9375rem] font-bold">
            {t("search")}
          </label>
          <p id={`${searchId}-hint`} className="m-0 text-sm text-muted">
            {t("searchHint")}
          </p>
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            // Enter would send the whole form: in the search, it does nothing.
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
              }
            }}
            autoComplete="off"
            aria-describedby={`${searchId}-hint ${searchId}-status`}
            className={textInput}
          />
          <p id={`${searchId}-status`} aria-live="polite" className="m-0 text-sm text-muted">
            {query.trim() === ""
              ? results.length > 0
                ? t("latest")
                : t("nothingToCite")
              : t("matches", { count: results.length })}
          </p>
          {results.length > 0 ? (
            <ul className="m-0 list-none border-t border-line p-0">
              {results.map((item) => (
                <li key={item.id} data-candidate={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line py-2">
                  <CitedText item={{ ...item, retained: true }} notRetained="" />
                  <button
                    type="button"
                    onClick={() => add(item)}
                    aria-label={t("citeItem", { title: item.title })}
                    className={`${button} ml-auto min-h-10 px-3.5 text-[0.9375rem]`}
                  >
                    {t("cite")}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

function CitedText({ item, notRetained }: { item: CitedFormItem; notRetained: string }) {
  return (
    <span className="min-w-0 flex-1 wrap-anywhere">
      <span className="font-bold">{item.title}</span>
      {item.axis ? <span className="ml-2 rounded bg-chip px-2 py-px text-[0.8125rem]">{item.axis}</span> : null}
      {item.retained ? null : <span className="block text-sm text-error">{notRetained}</span>}
    </span>
  );
}
