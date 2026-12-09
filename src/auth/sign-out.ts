import type { Auth } from "./auth";
import { getSessionUser } from "./session";

/**
 * Ends the session behind these request headers and confirms it is really gone. The library clears the
 * cookie and reports success even when deleting the session row failed, so the session is looked up again
 * with the original headers: if it still resolves, the sign-out failed and the token stays valid server-side.
 */
export async function signOutVerified(auth: Auth, requestHeaders: Headers): Promise<boolean> {
  const result = await auth.api.signOut({ headers: requestHeaders });
  if (result.success !== true) {
    return false;
  }
  return (await getSessionUser(requestHeaders, auth)) === null;
}
