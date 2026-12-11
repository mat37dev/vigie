"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef } from "react";
import { type PasswordActionState, updatePassword } from "@/app/[locale]/app/account/actions";
import { buttonPrimary, textInput } from "./ui";

type Props = { locale: string; minLength: number; maxLength: number };

const block = "m-0 flex max-w-96 flex-col gap-1.5";
const label = "text-[0.9375rem] font-bold";
const hint = "m-0 text-sm text-muted";

/**
 * The form that changes the member's password: the current one, then the new one twice. The answer is
 * announced and takes the focus: a success, or what to fix, with the field concerned marked invalid.
 */
export function PasswordForm({ locale, minLength, maxLength }: Props) {
  const t = useTranslations("Account");
  const [state, formAction, pending] = useActionState<PasswordActionState | null, FormData>(updatePassword, null);
  const messageRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state) {
      messageRef.current?.focus();
    }
  }, [state]);

  const status = state?.status;
  const currentInvalid = status === "wrongCurrent";
  const nextInvalid = status === "length" || status === "mismatch";

  return (
    <section aria-labelledby="password-title" className="max-w-measure">
      <h2 id="password-title" className="mt-0 mb-2 text-2xl">
        {t("passwordTitle")}
      </h2>
      <p className="mt-0 mb-5 text-[0.9375rem]">{t("passwordIntro")}</p>
      {status ? (
        <p
          ref={messageRef}
          tabIndex={-1}
          role={status === "done" ? "status" : "alert"}
          className={`mt-0 mb-5 border-l-4 bg-surface px-3.5 py-2.5 ${
            status === "done" ? "border-ok" : "border-error font-bold text-error"
          }`}
        >
          {t(`result.${status}`, { min: minLength, max: maxLength })}
        </p>
      ) : null}
      <form action={formAction} className="flex flex-col gap-5">
        <input type="hidden" name="locale" value={locale} />
        <div className={block}>
          <label htmlFor="password-current" className={label}>
            {t("current")}
          </label>
          <input
            id="password-current"
            name="current"
            type="password"
            autoComplete="current-password"
            required
            maxLength={maxLength}
            aria-invalid={currentInvalid || undefined}
            className={textInput}
          />
        </div>
        <div className={block}>
          <label htmlFor="password-next" className={label}>
            {t("next")}
          </label>
          <p id="password-next-hint" className={hint}>
            {t("nextHint", { min: minLength, max: maxLength })}
          </p>
          <input
            id="password-next"
            name="next"
            type="password"
            autoComplete="new-password"
            required
            minLength={minLength}
            maxLength={maxLength}
            aria-describedby="password-next-hint"
            aria-invalid={nextInvalid || undefined}
            className={textInput}
          />
        </div>
        <div className={block}>
          <label htmlFor="password-confirm" className={label}>
            {t("confirm")}
          </label>
          <input
            id="password-confirm"
            name="confirm"
            type="password"
            autoComplete="new-password"
            required
            minLength={minLength}
            maxLength={maxLength}
            aria-invalid={status === "mismatch" || undefined}
            className={textInput}
          />
        </div>
        <div>
          <button type="submit" className={buttonPrimary} disabled={pending}>
            {t("submit")}
          </button>
        </div>
      </form>
    </section>
  );
}
