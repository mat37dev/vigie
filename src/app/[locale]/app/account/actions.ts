"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/auth";
import { changePassword, type PasswordChangeStatus } from "@/auth/password";
import { loginPath } from "@/auth/session";
import { parseLocale } from "@/inbox/params";

export type PasswordActionState = { status: PasswordChangeStatus };

/**
 * Changes the signed-in member's password; this browser stays signed in, every other session is signed out.
 * Shaped for `useActionState`; a caller without a session goes to the login page.
 */
export async function updatePassword(_previous: PasswordActionState | null, formData: FormData): Promise<PasswordActionState> {
  const locale = parseLocale(formData.get("locale"));
  let status: PasswordChangeStatus;
  try {
    status = await changePassword(getAuth(), await headers(), {
      current: formData.get("current"),
      next: formData.get("next"),
      confirm: formData.get("confirm"),
    });
  } catch (error) {
    // Only the error type is logged: the message could echo what was typed.
    console.error("Password change failed:", error instanceof Error ? error.name : "unknown error");
    return { status: "failed" };
  }
  if (status === "signedOut") {
    redirect(loginPath(locale));
  }
  return { status };
}
