import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { user } from "@/db/auth-schema";
import type { Db } from "@/db/client";
import { articles, items, itemSheets, sheetReviews } from "@/db/schema";
import { currentWeek, weekBounds } from "@/digests/week";

/** What a member did in a week. */
export type MemberWeek = {
  id: string;
  name: string;
  /** Items kept or discarded, each one of a bulk discard included. */
  sorted: number;
  /** Sheets first written, whoever edited them since. */
  sheets: number;
  /** Review requests answered. */
  reviews: number;
  /** Articles published, for the member who started them: who pressed "Publish" is not recorded. */
  articles: number;
};

export type TeamWeek = {
  /** The Monday of the week, in Paris time, `YYYY-MM-DD`. */
  week: string;
  /** Every member with an account, by name. */
  members: MemberWeek[];
};

const count = sql<number>`count(*)::int`;

/**
 * What each member did in the current week, over all the packs: the weeks are those of the digests, Monday to
 * Sunday in Paris time. Each figure goes by the date of the act itself, never by the last change of the row.
 *
 * An item that expired or went back to the inbox is no longer sorted by anyone, so it leaves the count; its
 * sheet, which stays, does not. The work of a deleted account is left out, since nobody can be named for it.
 */
export async function getTeamWeek(db: Db, now: Date): Promise<TeamWeek> {
  const week = currentWeek(now);
  const { start, end } = weekBounds(week);
  const members = await db
    .select({ id: user.id, name: user.name })
    .from(user)
    .orderBy(sql`lower(${user.name})`, asc(user.handle));
  if (members.length === 0) {
    return { week, members: [] };
  }
  const ids = members.map((member) => member.id);
  const doneBy = (member: AnyPgColumn, at: AnyPgColumn) => and(inArray(member, ids), gte(at, start), lt(at, end));

  const [sorted, sheets, reviews, published] = await Promise.all([
    db
      .select({ id: items.decidedBy, count })
      .from(items)
      .where(and(doneBy(items.decidedBy, items.decidedAt), inArray(items.state, ["discarded", "retained"])))
      .groupBy(items.decidedBy),
    db
      .select({ id: itemSheets.authorId, count })
      .from(itemSheets)
      .where(doneBy(itemSheets.authorId, itemSheets.createdAt))
      .groupBy(itemSheets.authorId),
    db
      .select({ id: sheetReviews.answeredBy, count })
      .from(sheetReviews)
      .where(doneBy(sheetReviews.answeredBy, sheetReviews.answeredAt))
      .groupBy(sheetReviews.answeredBy),
    db
      .select({ id: articles.authorId, count })
      .from(articles)
      .where(and(doneBy(articles.authorId, articles.publishedAt), eq(articles.state, "published")))
      .groupBy(articles.authorId),
  ]);

  const countFor = (rows: Array<{ id: string | null; count: number }>, id: string) =>
    rows.find((row) => row.id === id)?.count ?? 0;
  return {
    week,
    members: members.map(({ id, name }) => ({
      id,
      name,
      sorted: countFor(sorted, id),
      sheets: countFor(sheets, id),
      reviews: countFor(reviews, id),
      articles: countFor(published, id),
    })),
  };
}
