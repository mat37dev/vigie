import { sql, type SQL } from "drizzle-orm";
import { filterSamples, items } from "@/db/schema";

/**
 * The items a member rescued from the filter: someone let them in, so the terms have no say on them any more.
 * For a condition, or a query that joins another table: elsewhere the query builder drops the table names.
 */
export function wasRescued(): SQL<boolean> {
  return sql<boolean>`exists (select 1 from ${filterSamples} as rescue where rescue.item_id = ${items.id} and rescue.rescued_at is not null)`;
}
