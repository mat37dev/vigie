import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { connection } from "next/server";
import { requireUser } from "@/auth/session";
import { BarChart } from "@/components/charts/bar-chart";
import { SignOutFailed } from "@/components/sign-out-failed";
import { TeamWeek } from "@/components/team-week";
import { TodayTask } from "@/components/today-task";
import { pageFrame, pageTitle } from "@/components/ui";
import { getDb } from "@/db/client";
import { digestsPath } from "@/digests/paths";
import { addDays, formatWeek } from "@/digests/week";
import { DISPLAY_TIME_ZONE } from "@/i18n/config";
import { formatDate, formatDateTime, localized } from "@/inbox/format";
import { firstValue, inboxPath } from "@/inbox/params";
import { firstName } from "@/public/members";
import { listPublicPacks } from "@/public/queries";
import { retainedPath } from "@/retained/params";
import { DOWN_AFTER_DAYS } from "@/sources/health";
import { readjustmentPath } from "@/sources/readjustment";
import { getToday } from "@/today/queries";
import { EXPIRY_NOTICE_DAYS, SORT_LATE_AFTER_DAYS, type TodayTask as Task } from "@/today/tasks";
import { getTeamWeek } from "@/today/team";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "Today" });
  return { title: t("metaTitle") };
}

const WHEN = ["today", "week", "later"] as const;

/** A `YYYY-MM-DD` day at noon UTC: the same calendar day in every time zone of Europe. */
const noonOf = (day: string) => new Date(`${day}T12:00:00Z`);

/**
 * The first page of the members' area: what the member has to do today, this week and later, each task with the
 * button that leads to it; beside it, how much they sorted this week, what each member did, the state of the watch and the routine.
 */
export default async function TodayPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const user = await requireUser(locale);
  await connection();
  const query = await searchParams;
  const t = await getTranslations({ locale, namespace: "Today" });
  const inbox = await getTranslations({ locale, namespace: "Inbox" });
  const db = getDb();
  const now = new Date();
  const [today, team, packs] = await Promise.all([getToday(db, user, now), getTeamWeek(db, now), listPublicPacks(db)]);
  const names = new Map(packs.map((pack) => [pack.id, localized(pack.config.name, locale)]));
  const packName = (id: string | undefined) => (id ? (names.get(id) ?? id) : "");
  const name = firstName(user.name);
  const date = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: DISPLAY_TIME_ZONE,
  }).format(now);
  const longDay = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const teamDays = { from: longDay.format(noonOf(team.week)), to: longDay.format(noonOf(addDays(team.week, 6))) };
  const packList = new Intl.ListFormat(locale, { type: "conjunction" }).format(today.packIds.map((id) => packName(id)));

  const textOf = (task: Task): string => {
    const key = `tasks.${task.kind}` as const;
    if (task.kind === "readjust") {
      return task.done ? t(`${key}.doneText`, { date: formatDate(noonOf(task.due ?? ""), locale) }) : t(`${key}.text`);
    }
    if (task.done) {
      return t(`${key}.doneText`);
    }
    if (task.kind === "sort" && task.late) {
      return t("tasks.sort.late", { late: task.late, days: SORT_LATE_AFTER_DAYS });
    }
    if (task.kind === "sources") {
      const { down = 0, silent = 0 } = task;
      return [
        down > 0 ? t("tasks.sources.down", { count: down, days: DOWN_AFTER_DAYS }) : "",
        silent > 0 ? t("tasks.sources.silent", { count: silent }) : "",
      ]
        .filter(Boolean)
        .join(" ");
    }
    return t(`${key}.text`);
  };
  const actionOf = (task: Task): string => {
    switch (task.kind) {
      case "sort":
        return inboxPath(locale, { pack: task.packId });
      case "crossCheck":
        return retainedPath(locale, { pack: task.packId });
      case "review":
        return retainedPath(locale, { review: "todo" });
      case "digest":
        return digestsPath(locale, task.packId);
      case "sources":
        return `/${locale}/app/sources`;
      case "readjust":
        return readjustmentPath(locale, { pack: task.packId });
    }
  };

  const groups = WHEN.map((when) => ({ when, tasks: today.tasks.filter((task) => task.when === when) })).filter(
    (group) => group.tasks.length > 0,
  );
  const allDone = today.tasks.filter((task) => task.when === "today").every((task) => task.done);
  // The open tasks are numbered in the order of the page; the done ones show a tick.
  const ordered = groups.flatMap((group) => group.tasks);
  const numbers = new Map(ordered.filter((task) => !task.done).map((task, index) => [task, index + 1]));
  const firstOpen = ordered.find((task) => !task.done);

  return (
    <main className={`${pageFrame} flex-1 pt-8 pb-12`}>
      {firstValue(query.signout) === "failed" ? <SignOutFailed message={inbox("signOutFailed")} /> : null}
      <h1 className={`${pageTitle} mt-4`}>{name ? t("hello", { name }) : t("helloAnonymous")}</h1>
      <p className="mt-2 mb-0 text-[1.0625rem] text-muted first-letter:uppercase">{t("summary", { date, packs: packList })}</p>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)_19rem] gap-10 max-[60rem]:grid-cols-1">
        <div className="min-w-0">
          {groups.map((group) => (
            <section key={group.when} data-when={group.when} aria-labelledby={`when-${group.when}`} className="mb-8">
              <h2 id={`when-${group.when}`} className="mt-0 mb-3 font-sans text-sm font-bold tracking-[0.06em] text-muted uppercase">
                {t(group.when)}
              </h2>
              <ol className="m-0 flex list-none flex-col gap-3 p-0">
                {group.tasks.map((task) => (
                    <TodayTask
                      key={`${task.kind}-${task.packId ?? "all"}`}
                      kind={task.kind}
                      number={numbers.get(task) ?? 0}
                      title={t(`tasks.${task.kind}.title`, { count: task.count, pack: packName(task.packId) })}
                      text={textOf(task)}
                      notice={
                        task.expiring ? t("tasks.sort.expiring", { count: task.expiring, days: EXPIRY_NOTICE_DAYS }) : undefined
                      }
                      doneLabel={t("done")}
                      done={task.done}
                      primary={task === firstOpen}
                      action={{ href: actionOf(task), label: t(`tasks.${task.kind}.action`) }}
                    />
                ))}
              </ol>
              {group.when === "today" && allDone ? (
                <p data-all-done className="mt-3 mb-0 font-bold">
                  {t("allDone")}
                </p>
              ) : null}
            </section>
          ))}
        </div>

        <aside className="flex flex-col gap-6">
          <section data-rhythm className="rounded-lg border border-line px-4 py-3">
            <h2 className="mt-0 mb-2 font-sans text-base font-bold tracking-normal">{t("rhythmTitle")}</h2>
            <BarChart
              orientation="vertical"
              title={t("rhythmChart", { week: formatWeek(today.rhythm[0].day, locale) })}
              bars={today.rhythm.map((day) => ({
                label: new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(noonOf(day.day)),
                value: day.count,
              }))}
            />
          </section>

          <section data-team className="rounded-lg border border-line px-4 py-3">
            <h2 className="mt-0 mb-1 font-sans text-base font-bold tracking-normal">{t("teamTitle")}</h2>
            <p className="mt-0 mb-2 text-sm text-muted">{t("teamPeriod", teamDays)}</p>
            <TeamWeek
              caption={t("teamCaption", teamDays)}
              labels={{
                member: t("teamFigure"),
                sorted: t("teamSorted"),
                sheets: t("teamSheets"),
                reviews: t("teamReviews"),
                articles: t("teamArticles"),
              }}
              members={team.members}
            />
            <p className="mt-2 mb-0 text-xs text-muted">{t("teamNote")}</p>
          </section>

          <section data-health className="rounded-lg border border-line px-4 py-3">
            <h2 className="mt-0 mb-2 font-sans text-base font-bold tracking-normal">{t("healthTitle")}</h2>
            <dl className="m-0 text-[0.9375rem]">
              <Row label={t("lastCollection")}>
                <span data-late={today.health.late ? "true" : undefined} className={today.health.late ? "font-bold text-error" : ""}>
                  {today.health.lastCollectionAt ? formatDateTime(today.health.lastCollectionAt, locale) : t("noCollection")}
                  {today.health.late ? ` · ${t("collectionLate")}` : ""}
                </span>
              </Row>
              <Row label={t("failingSources")}>
                <span className={today.health.failingSources > 0 ? "font-bold text-error" : ""}>{today.health.failingSources}</span>
              </Row>
              {today.health.hiddenEvidence > 0 ? (
                <Row label={t("hiddenEvidence")}>
                  <Link data-hidden-evidence href={`/${locale}/app/sources`} className="font-bold text-error">
                    {today.health.hiddenEvidence}
                  </Link>
                </Row>
              ) : null}
              <Row label={t("kept")}>{today.health.kept}</Row>
              <Row label={t("publishedDigests")}>{today.health.publishedDigests}</Row>
            </dl>
          </section>

          <section className="rounded-lg border border-dashed border-line-strong px-4 py-3">
            <h2 className="mt-0 mb-2 font-sans text-base font-bold tracking-normal">{t("routineTitle")}</h2>
            <ul className="m-0 flex flex-col gap-1.5 pl-5 text-[0.9375rem]">
              {(["daily", "weekly", "monthly", "always"] as const).map((key) => (
                <li key={key}>{t(`routine.${key}`)}</li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </main>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line py-1.5 last:border-b-0">
      <dt className="text-muted">{label}</dt>
      <dd className="m-0 text-right tabular-nums">{children}</dd>
    </div>
  );
}
