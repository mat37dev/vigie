"use client";

import { useTranslations } from "next-intl";
import { unstable_rethrow } from "next/navigation";
import {
  type RefObject,
  startTransition,
  type SubmitEvent,
  useActionState,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import type { Conflict } from "@/drafts/conflict";
import { DraftKeeper, type DraftOffer } from "@/drafts/keeper";
import { isSaveShortcut, leavesPage, redirectsTo, samePage } from "@/drafts/leave";
import type { DraftValues } from "@/drafts/version";
import { useReady } from "./use-ready";

/** How often what is typed is stored, in milliseconds. */
const KEEP_EVERY = 3_000;

/** The part of the Navigation API used here, which TypeScript does not describe yet. */
type NavigateEvent = Event & { navigationType: string; destination: { url: string; sameDocument: boolean } };

/** The answer of a save the server never gave: it failed, or could not be reached. */
type Failed = { status: "failed" };

/**
 * An answer of the server: the values it got; with a save, the version it now holds; with a refusal because another
 * member saved the document meanwhile, their version.
 */
type Answer<V extends DraftValues> = { status: string; values: V; version?: string; conflict?: Conflict<V> };

/** What becomes of a conflict: still to settle, or the form took the other version, over nothing typed (`loaded`) or not. */
export type ConflictStep = "open" | "loaded" | "taken";

export type FormConflict<V extends DraftValues> = Conflict<V> & { step: ConflictStep };

type Options<V extends DraftValues, S extends Answer<V>> = {
  /** The server action of the form. */
  action: (previous: null, formData: FormData) => Promise<S>;
  /** Where the draft is stored, see `draftKey`. */
  storageKey: string;
  /** The document as the server holds it, with the fields the form sends. The same object until the page brings another. */
  saved: V;
  published?: boolean;
  /** The page the server leads to once it has saved, for a form that does not stay on its own. */
  savedLeadsTo?: string;
  /** Reads the fields of the form. */
  read: (formData: FormData) => V;
};

export type FormDraft<V extends DraftValues, S> = {
  formRef: RefObject<HTMLFormElement | null>;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  /** The last answer of the server. */
  state: S | Failed | null;
  pending: boolean;
  /**
   * The form may be sent: the page is ready and no save is on its way. Every submit button must be disabled without
   * it: before the scripts run, the browser would send the form itself, with the whole text in the address.
   */
  canSubmit: boolean;
  /** The save under way, or the last one, was asked with the keyboard shortcut. */
  byShortcut: boolean;
  /** What the fields start from; `round` changes when they must start again, so it is their key. */
  start: { round: number; values: V };
  offer: DraftOffer | null;
  /** What became of the last offer. */
  outcome: "restored" | "discarded" | null;
  restore: () => void;
  discard: () => void;
  /** The last save was refused: another member saved the document since the version the form starts from. */
  conflict: FormConflict<V> | null;
  /** Saves what is typed in place of the version shown by the conflict, and of no later one. Never publishes. */
  replaceTheirs: () => void;
  /** Shows their version in the form; what is typed stays as a draft. */
  takeTheirs: () => void;
};

/**
 * Keeps a long form from losing what is typed. It stores a local draft every few seconds and offers it back when
 * the form opens; asks before the page is left with unsaved changes; and saves with Ctrl+S or Cmd+S, by pressing the
 * form's "save" button. The form is sent by hand rather than by React, which would reset the fields after the answer:
 * what is typed while a save is on its way stays.
 *
 * Leaving is noticed at the document, not with the `onNavigate` of each link, so that no link can be forgotten:
 * - a link of the site, the sign-out button, and a form marked `data-leaves`: a question, asked before the router or
 *   the form gets the event;
 * - back and forward: the same question where the browser has the Navigation API and lets the move be cancelled;
 * - closing, reloading, or another site: the browser's own question.
 * A second Back in a row, and a browser without that API, cannot be stopped: the draft makes up for it.
 *
 * Each save says which version the text starts from (`base`), and the server refuses one that would overwrite the
 * version of another member: the form keeps what is typed, and the member chooses. Until then, saving again is
 * refused again.
 */
export function useFormDraft<V extends DraftValues, S extends Answer<V>>({
  action,
  storageKey,
  saved,
  published = false,
  savedLeadsTo,
  read,
}: Options<V, S>): FormDraft<V, S> {
  const t = useTranslations("Drafts");
  const [keeper] = useState(() => new DraftKeeper<V>(() => window.localStorage, storageKey, saved, published));
  const [state, send, pending] = useActionState<S | Failed | null, FormData>(async (_previous, formData) => {
    try {
      return await action(null, formData);
    } catch (error) {
      if (savedLeadsTo !== undefined && redirectsTo(error, savedLeadsTo)) {
        // Saved: said before the router closes this page, which stores what the form still has unsaved.
        keeper.savedAndLeft(read(formData), published);
      }
      // A redirect (the session expired) goes on; anything else would replace the page, and the text, by an error.
      unstable_rethrow(error);
      return { status: "failed" };
    }
  }, null);

  const ready = useReady();
  const formRef = useRef<HTMLFormElement>(null);
  const [start, setStart] = useState({ round: 0, values: saved });
  const [offer, setOffer] = useState<DraftOffer | null>(null);
  const [outcome, setOutcome] = useState<"restored" | "discarded" | null>(null);
  const [byShortcut, setByShortcut] = useState(false);
  /** The answer whose conflict is settled, and how: a later answer may bring another conflict. */
  const [settled, setSettled] = useState<{ answer: unknown; step: ConflictStep } | null>(null);
  // Read by the listeners, before React renders the pending state: two quick presses send the form once.
  const sending = useRef(false);
  const shortcut = useRef(false);
  const answered = useRef(state);
  /** What the save under way sent. */
  const sent = useRef<V | null>(null);

  const startFrom = (values: V) => setStart(({ round }) => ({ round: round + 1, values }));
  const valuesOf = (form: HTMLFormElement) => read(new FormData(form));

  /** Sends the form, unless a save is already on its way. */
  const sendForm = (form: HTMLFormElement, formData: FormData, base: string) => {
    sending.current = true;
    sent.current = valuesOf(form);
    // Stored before it is sent: an expired session or a failure of the server then loses nothing.
    keeper.keep(sent.current);
    formData.set("base", base);
    startTransition(() => send(formData));
  };

  const follow = useEffectEvent((form: HTMLFormElement) => {
    if (state !== answered.current) {
      answered.current = state;
      sending.current = false;
      if (state && "values" in state && (state.status === "done" || state.status === "unchanged")) {
        const values = valuesOf(form);
        // The server may complete a field, such as an address left empty: show it, unless it was changed since.
        for (const [name, value] of Object.entries(state.values)) {
          const field = form.elements.namedItem(name);
          if (state.status === "done" && field instanceof HTMLInputElement && typeof value === "string" && values[name] === sent.current?.[name]) {
            field.value = value;
          }
        }
        keeper.answered(state.values, state.version ?? keeper.base, valuesOf(form));
        setOffer(null);
        setOutcome(null);
      }
    }
    if (keeper.refreshed(saved, published, valuesOf(form))) {
      startFrom(saved);
      // Nothing was typed: the version of the other member is in the form, there is nothing to choose.
      setSettled({ answer: state, step: "loaded" });
    }
    setOffer(keeper.offer);
  });

  const open = useEffectEvent((form: HTMLFormElement) => {
    sending.current = false;
    setByShortcut(false);
    setOutcome(null);
    if (keeper.open(valuesOf(form)).startAgain) {
      startFrom(saved);
    }
    setOffer(keeper.offer);
  });

  const keep = useEffectEvent((form: HTMLFormElement) => keeper.keep(valuesOf(form)));

  /** Whether the page may be left: nothing is unsaved, or the member says so. */
  const mayLeave = useEffectEvent((form: HTMLFormElement, signingOut: boolean) => {
    const values = valuesOf(form);
    if (!keeper.isDirty(values)) {
      return true;
    }
    const kept = keeper.keep(values);
    return window.confirm(t(signingOut ? "leaveSignOut" : kept ? "leave" : "leaveNotKept"));
  });

  // The page brings a new version, or the server answered. Before the next effect, which looks for a draft.
  useEffect(() => {
    if (formRef.current) {
      follow(formRef.current);
    }
  }, [state, saved, published]);

  // Next.js hides a page it leaves rather than removing it: this runs again each time the form is shown.
  useEffect(() => {
    const form = formRef.current;
    if (!form) {
      return;
    }
    const listeners = new AbortController();
    const listen = { capture: true, signal: listeners.signal };
    const stop = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    open(form);
    const timer = window.setInterval(() => keep(form), KEEP_EVERY);
    // A phone may end a page in the background without another event.
    document.addEventListener("visibilitychange", () => void keep(form), listen);

    document.addEventListener(
      "keydown",
      (event) => {
        const save = form.querySelector<HTMLButtonElement>("button[name=intent][value=save]");
        if (!save || !isSaveShortcut(event)) {
          return;
        }
        // Typing in another form of the page, such as a review note: this save is not the one asked for.
        const typedIn = event.target instanceof Element ? event.target.closest("form") : null;
        if (typedIn && typedIn !== form) {
          return;
        }
        event.preventDefault();
        if (!sending.current && !event.repeat) {
          shortcut.current = true;
          form.requestSubmit(save);
        }
      },
      listen,
    );

    document.addEventListener(
      "click",
      (event) => {
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
        const target = link && { href: link.href, target: link.target, download: link.hasAttribute("download") };
        if (target && leavesPage(target, event, window.location.href) && !mayLeave(form, false)) {
          stop(event);
        }
      },
      listen,
    );
    document.addEventListener(
      "submit",
      (event) => {
        if (!(event.target instanceof HTMLFormElement)) {
          return;
        }
        const signingOut = event.target.hasAttribute("data-sign-out");
        if ((signingOut || event.target.hasAttribute("data-leaves")) && !mayLeave(form, signingOut)) {
          stop(event);
        }
      },
      listen,
    );
    const { navigation } = window as Window & { navigation?: EventTarget };
    navigation?.addEventListener(
      "navigate",
      (event) => {
        const { navigationType, destination } = event as NavigateEvent;
        const leaves = navigationType === "traverse" && destination.sameDocument && !samePage(destination.url, window.location.href);
        if (leaves && event.cancelable && !mayLeave(form, false)) {
          event.preventDefault();
        }
      },
      listen,
    );
    window.addEventListener(
      "beforeunload",
      (event) => {
        keep(form);
        if (keeper.isDirty(read(new FormData(form)))) {
          event.preventDefault();
        }
      },
      listen,
    );

    return () => {
      window.clearInterval(timer);
      listeners.abort();
      keep(form);
    };
  }, [keeper, read]);

  const refused = state && "conflict" in state ? state.conflict : undefined;
  const conflict = refused ? { ...refused, step: settled?.answer === state ? settled.step : ("open" as const) } : null;

  return {
    formRef,
    state,
    pending,
    canSubmit: ready && !pending,
    byShortcut,
    start,
    offer,
    outcome,
    onSubmit(event) {
      event.preventDefault();
      if (sending.current) {
        return;
      }
      const form = event.currentTarget;
      setByShortcut(shortcut.current);
      shortcut.current = false;
      sendForm(form, new FormData(form, event.nativeEvent.submitter), keeper.base);
    },
    restore() {
      const form = formRef.current;
      if (form && keeper.isDirty(valuesOf(form)) && !window.confirm(t("replaceTyped"))) {
        return;
      }
      startFrom(keeper.restore());
      setSettled(null);
      setOffer(null);
      setOutcome("restored");
    },
    discard() {
      if (formRef.current) {
        keeper.discard(valuesOf(formRef.current));
        setOffer(keeper.offer);
        setOutcome("discarded");
      }
    },
    conflict,
    replaceTheirs() {
      const form = formRef.current;
      if (!form || !conflict || sending.current) {
        return;
      }
      setByShortcut(false);
      const formData = new FormData(form);
      formData.set("intent", "save");
      formData.set("replaces", "1");
      sendForm(form, formData, conflict.version);
    },
    takeTheirs() {
      const form = formRef.current;
      if (!form || sending.current || (!keeper.keep(valuesOf(form)) && !window.confirm(t("takeNotKept")))) {
        return;
      }
      keeper.takeSaved(saved, published, valuesOf(form));
      startFrom(saved);
      setOffer(keeper.offer);
      setOutcome(null);
      setSettled({ answer: state, step: "taken" });
    },
  };
}
