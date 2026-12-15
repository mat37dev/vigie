import { connection } from "next/server";
import { dispatchCollect, isAuthorizedCron, shouldTriggerCollect } from "@/collect/dispatch";
import { getDb } from "@/db/client";
import { getLastSuccessfulCollectionAt } from "@/sources/last-collection";

const DEFAULT_REPOSITORY = "mat37dev/vigie";

/**
 * Called once a day by the host's cron job (see `vercel.json`). When the last successful collection is too old, asks GitHub
 * to run the collect workflow. The token never appears in an answer or a log line.
 */
export async function GET(request: Request): Promise<Response> {
  // Read at request time: the answer depends on the database and the clock.
  await connection();
  if (!isAuthorizedCron(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  // A run that crashed, or where every source failed, does not hold back the retrigger.
  const last = await getLastSuccessfulCollectionAt(getDb());
  if (!shouldTriggerCollect(last, new Date())) {
    return Response.json({ triggered: false });
  }

  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) {
    console.error("The collection is late, but GITHUB_DISPATCH_TOKEN is not set: cannot ask for a run.");
    return Response.json({ error: "GITHUB_DISPATCH_TOKEN is not set" }, { status: 500 });
  }

  const repository = process.env.GITHUB_REPOSITORY?.trim() || DEFAULT_REPOSITORY;
  const result = await dispatchCollect({ fetch, token, repository });
  if (!result.ok) {
    console.error(`GitHub refused to run the collect workflow (status ${result.status}).`);
    return Response.json({ error: "GitHub refused the run", status: result.status }, { status: 502 });
  }
  return Response.json({ triggered: true });
}
