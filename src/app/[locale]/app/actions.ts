"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/auth";
import { signOutTarget } from "@/auth/gate";

/**
 * Ends the session through the auth library, which also clears its cookie, then goes to the login page.
 * When the session could not be ended the member stays in the app and is told so.
 */
export async function signOut(formData: FormData): Promise<void> {
  const locale = formData.get("locale");
  let signedOut = false;
  try {
    signedOut = (await getAuth().api.signOut({ headers: await headers() })).success === true;
  } catch (error) {
    // Only the error type is logged.
    console.error("Sign-out failed:", error instanceof Error ? error.name : "unknown error");
  }
  redirect(signOutTarget(locale, signedOut));
}
