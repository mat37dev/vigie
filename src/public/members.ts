/*
 * The only thing public pages say about a member: the first name of whoever kept an item, so that the sorting
 * work shows. Never the full name, the e-mail or the GitHub login.
 */

/** The first word of an account name; null when the name is empty. */
export function firstName(name: string): string | null {
  const [first] = name.trim().split(/\s+/);
  return first ? first : null;
}

/**
 * The "kept on … by …" line of a retained item, from the `PublicItem` messages: with the first name when it is
 * known, without it once the account is gone; undefined for an item with no decision date.
 */
export function keptLabel(
  t: (key: "kept" | "keptBy", values: { date: string; name?: string }) => string,
  item: { decidedAt: Date | null; keptBy: string | null },
  formatDate: (date: Date) => string,
): string | undefined {
  if (item.decidedAt === null) return undefined;
  const date = formatDate(item.decidedAt);
  return item.keptBy === null ? t("kept", { date }) : t("keptBy", { date, name: item.keptBy });
}
