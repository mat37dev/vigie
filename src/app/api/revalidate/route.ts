import { revalidateTag } from "next/cache";
import { isAuthorizedCron } from "@/collect/dispatch";
import { parseRevalidateRequest } from "@/public/cache-tags";

/** Longest body read: a full list of tags fits in it. */
const MAX_BODY_LENGTH = 10_000;

/** The JSON of a body, null for an empty one, undefined when it cannot be read as JSON. */
function parseBody(text: string): unknown {
  if (text.trim() === "") {
    return null;
  }
  if (text.length > MAX_BODY_LENGTH) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Expires cached public pages: called by the scripts that change the database from outside the site (the collection,
 * `packs:refilter`), and by hand to force a refresh. Takes the same secret as the cron route. The body names the
 * tags (`{"tags": ["pack:salesforce"]}`); without one, every public page is expired.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isAuthorizedCron(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const tags = parseRevalidateRequest(parseBody(await request.text()));
  if (tags === null) {
    return Response.json({ error: "unknown tags" }, { status: 400 });
  }
  for (const tag of tags) {
    // At once: a named profile such as "max" would show the old data to one more visitor.
    revalidateTag(tag, { expire: 0 });
  }
  return Response.json({ expired: tags });
}
