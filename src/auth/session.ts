import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { type Auth, getAuth } from "./auth";

export type SessionUser = { id: string; email: string; name: string; handle: string };

/** The signed-in user for these request headers, or null without a valid session. */
export async function getSessionUser(
  requestHeaders: Headers,
  auth: Auth = getAuth(),
): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (!session) {
    return null;
  }
  const { id, email, name, handle } = session.user;
  return { id, email, name, handle };
}

/** The signed-in user of the current request; redirects to the login page otherwise. */
export async function requireUser(locale: string): Promise<SessionUser> {
  const user = await getSessionUser(await headers());
  if (!user) {
    redirect(`/${locale}/login`);
  }
  return user;
}
