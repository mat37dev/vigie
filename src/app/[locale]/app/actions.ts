"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/auth";
import { loginPath } from "@/auth/session";

/** Ends the session through the auth library, which also clears its cookie, then goes to the login page. */
export async function signOut(formData: FormData): Promise<void> {
  const locale = String(formData.get("locale") ?? "");
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch (error) {
    // Only the error type is logged. The member still lands on the login page.
    console.error("Sign-out failed:", error instanceof Error ? error.name : "unknown error");
  }
  redirect(loginPath(locale));
}
