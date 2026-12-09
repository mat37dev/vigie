"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/auth";
import { signOutTarget } from "@/auth/gate";
import { signOutVerified } from "@/auth/sign-out";

/**
 * Ends the session through the auth library, which also clears its cookie, then goes to the login page.
 * The session is looked up again afterwards: when it could not really be ended the member is told so.
 */
export async function signOut(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  let signedOut = false;
  try {
    signedOut = await signOutVerified(getAuth(), await headers());
  } catch (error) {
    // Only the error type is logged.
    console.error("Sign-out failed:", error instanceof Error ? error.name : "unknown error");
  }
  redirect(signOutTarget(locale, signedOut));
}
