import { type Auth, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./auth";
import { authRequest } from "./handler";

/**
 * - `done`: the password changed; every other session of the member is signed out.
 * - `sessionsKept`: the password changed, but the other sessions could not be signed out.
 * - `mismatch`: the two new passwords differ. `length`: the new one is too short or too long.
 * - `wrongCurrent`: the current password is wrong. `rateLimited`: too many attempts, try again later.
 * - `signedOut`: no session. `failed`: anything else.
 */
export type PasswordChangeStatus =
  | "done"
  | "sessionsKept"
  | "mismatch" 
  | "length"
  | "wrongCurrent"
  | "rateLimited"
  | "signedOut"
  | "failed";

export type PasswordChangeInput = { current: unknown; next: unknown; confirm: unknown };

/** What the form checks before asking the auth library: the same length rule as the account script. */
export function checkNewPassword(next: string, confirm: string): "mismatch" | "length" | null {
  if (next.length < PASSWORD_MIN_LENGTH || next.length > PASSWORD_MAX_LENGTH) {
    return "length";
  }
  return next === confirm ? null : "mismatch";
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function errorCode(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    return body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : null;
  } catch {
    return null;
  }
}

/**
 * Changes the signed-in member's password through the auth handler, so its rate limit applies, then signs out
 * their other sessions. This browser keeps its session: the library's own option would end it too and open a
 * new one, which the page drawn after the change, still reading the old cookie, would not see.
 */
export async function changePassword(
  auth: Auth,
  requestHeaders: Headers,
  input: PasswordChangeInput,
): Promise<PasswordChangeStatus> {
  const current = text(input.current);
  const next = text(input.next);
  const refused = checkNewPassword(next, text(input.confirm));
  if (refused) {
    return refused;
  }
  const response = await auth.handler(
    authRequest(
      requestHeaders,
      "/change-password",
      { currentPassword: current, newPassword: next, revokeOtherSessions: false },
      { withSession: true },
    ),
  );
  if (response.status === 429) {
    return "rateLimited";
  }
  if (response.status === 401) {
    return "signedOut";
  }
  if (!response.ok) {
    const code = response.status === 400 ? await errorCode(response) : null;
    // A current password over the length limit is refused before it is checked: it is wrong all the same.
    return code === "INVALID_PASSWORD" || code === "PASSWORD_TOO_LONG" ? "wrongCurrent" : "failed";
  }
  try {
    await auth.api.revokeOtherSessions({ headers: requestHeaders });
    return "done";
  } catch (error) {
    console.error("Signing out the other sessions failed:", error instanceof Error ? error.name : "unknown error");
    return "sessionsKept";
  }
}
