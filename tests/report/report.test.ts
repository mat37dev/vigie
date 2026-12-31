import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/auth/session";
import { ReportPreview } from "@/components/report-preview";
import type { Db } from "@/db/client";
import { items, itemSheets, packs, type NewItem, type NewItemSheet, sourceStats } from "@/db/schema";
import { listPacks } from "@/inbox/queries";
import { makePack } from "../helpers/packs";
import { reportCsv } from "@/report/csv";
import { reportDocument } from "@/report/document";
import { reportMarkdown } from "@/report/markdown";
import { reportFilePath, reportPath } from "@/report/paths";
import { loadReport } from "@/report/queries";
import { reportFileResponse } from "@/report/response";
import { loadReportWords, type Translate } from "@/report/words";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import { closeTestDb, createTestDb } from "../helpers/db";
import { addItem, addPack, addUser } from "../helpers/inbox";

const PACK = "salesforce";
const ORIGIN = "https://vigie.example";
const NOW = new Date("2026-12-15T12:00:00Z");
const PERIOD = { from: "2026-12-08", to: "2026-12-14" };
const EXCERPT = "SECRET-EXCERPT-77";
const MEMBER: SessionUser = { id: "ada", email: "ada@example.com", name: "Member ada", handle: "ada" };

let db: Db;

const words = (locale: "fr" | "en") =>
  loadReportWords(async (namespace) => createTranslator({ locale, messages: locale === "fr" ? fr : en, namespace: namespace as never }) as unknown as Translate);

beforeEach(async () => {
  db = await createTestDb();
  await addPack(db, PACK, [
    { key: "feed", name: "Blog | officiel", category: "official", method: "push", lang: "en", firstSeenAt: new Date("2026-12-01T08:00:00Z") },
    { key: "press", name: "Presse", lang: "fr", firstSeenAt: new Date("2026-12-10T08:00:00Z") },
    { key: "gone", name: "Gone", firstSeenAt: new Date("2026-12-01T08:00:00Z"), removedAt: new Date("2026-12-05T08:00:00Z") },
    { key: "manual", type: "manual", name: "Manual", category: "search", owner: "", firstSeenAt: new Date("2026-12-01T08:00:00Z") },
  ]);
  const config = makePack(PACK, []).config;
  await db.update(packs).set({
    config: {
      ...config,
      name: { fr: "Salesforce FR", en: "Salesforce EN" },
      question: { fr: "Faut-il adopter LWC ?", en: "Should we adopt LWC?" },
      axes: [...config.axes, { id: "security", name: { fr: "Sécurité", en: "Security" }, keywords: { fr: [], en: [] }, queries: [] }],
      readjustments: [
        { date: "2026-12-10", pr: 42, summary: { fr: "Plus de presse française", en: "More French press" } },
        { date: "2026-12-02", pr: 7, summary: { fr: "Avant la période", en: "Before the period" } },
      ],
    },
  });
  await addUser(db, "ada");
});

afterEach(async () => {
  await closeTestDb(db);
});

async function keep(item: Partial<NewItem> & { sourceKey?: string } = {}, sheet: Partial<NewItemSheet> = {}): Promise<number> {
  const itemId = await addItem(db, PACK, {
    excerpt: EXCERPT,
    state: "retained",
    axes: ["components"],
    publishedAt: new Date("2026-12-08T23:30:00Z"), // 9 December in Paris
    collectedAt: new Date("2026-12-09T08:00:00Z"),
    decidedAt: new Date("2026-12-10T08:00:00Z"),
    ...item,
  });
  await db.insert(itemSheets).values({
    itemId,
    summary: "First line.\nSecond line.",
    summaryLang: "en",
    authorIdentity: true,
    intention: true,
    freshness: true,
    evidence: true,
    crossChecked: false,
    relevance: true,
    impact: "high",
    impactNote: "It changes our builds",
    axis: "components",
    tags: ["lwc", "build"],
    authorId: "ada",
    ...sheet,
  });
  return itemId;
}

async function load(period = PERIOD) {
  const [pack] = await listPacks(db);
  return loadReport(db, pack, { period, now: NOW });
}

async function markdown(locale: "fr" | "en" = "en", period = PERIOD): Promise<string> {
  return reportMarkdown(reportDocument(await load(period), { locale, origin: ORIGIN, words: await words(locale) }));
}

async function csv(locale: "fr" | "en" = "en", period = PERIOD): Promise<string> {
  return reportCsv(await load(period), { locale, words: await words(locale) });
}

/** The lines of a section of the Markdown, from its heading to the next one of the same level. */
function section(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = text.indexOf("\n## ", start + 4);
  return text.slice(start, end === -1 ? undefined : end);
}

describe("the Markdown report", () => {
  it("opens with the topic, its question and the period", async () => {
    const text = await markdown("fr");
    expect(text.startsWith("# Veille Salesforce FR : chiffres et infos retenues\n")).toBe(true);
    expect(text).toContain("Faut-il adopter LWC ?");
    expect(text).toContain("8 déc. 2026");
    expect(text).toContain("14 déc. 2026");
    expect(text).toContain(`(${ORIGIN}/fr/packs/salesforce/method)`);
  });

  it("gives the funnel, the axes and the keep rate of each source", async () => {
    await keep();
    await addItem(db, PACK, { state: "discarded", collectedAt: new Date("2026-12-09T08:00:00Z"), decidedAt: new Date("2026-12-10T08:00:00Z"), discardReason: "shallow" });
    await addItem(db, PACK, { state: "filtered", collectedAt: new Date("2026-12-09T08:00:00Z") });
    await db.insert(sourceStats).values({ sourceId: `${PACK}/feed`, day: "2026-12-09", newCount: 2, filteredCount: 1 });

    const text = await markdown();

    expect(section(text, "From collected to kept")).toContain(
      "| Step | Items |\n| --- | ---: |\n| Collected | 3 |\n| Past the filter | 2 |\n| Sorted | 2 |\n| Kept | 1 |\n",
    );
    expect(section(text, "Items per axis")).toContain("| Components | 1 |\n| Security | 0 |\n");
    const sources = section(text, "Keep rate per source");
    expect(sources).toContain("| Blog \\| officiel | Official sources | English | Push | 3 | 1 | 1 | 50% |");
    // Nothing to say of a source removed before the period, nor of links added by hand when there are none.
    expect(sources).not.toContain("Gone");
    expect(sources).not.toContain("Added by hand");
    expect(section(text, "Why items were discarded")).toContain("| Shallow | 1 |");
  });

  it("lists the kept items with a link, then their sheets by axis, in the language they were written in", async () => {
    await keep({ title: "Second", decidedAt: new Date("2026-12-11T08:00:00Z") }, { axis: "security", summary: "Un résumé", summaryLang: "fr" });
    await keep({ title: "First", url: "https://example.com/first" });

    const text = await markdown("fr");

    expect(section(text, "Infos retenues")).toContain(
      "| [First](https://example.com/first) | Blog \\| officiel | Anglais | 9 déc. 2026 | Composants | Fort | 5/6 |",
    );
    const sheets = section(text, "Fiches des infos retenues");
    expect(sheets.indexOf("### Composants")).toBeLessThan(sheets.indexOf("### Sécurité"));
    expect(sheets).toContain("**[First](https://example.com/first)**");
    expect(sheets).toContain("Résumé en anglais : First line. Second line.");
    expect(sheets).toContain("Résumé en français : Un résumé");
    expect(sheets).toContain("It changes our builds");
    expect(sheets).toContain("Member ada");
  });

  it("only takes what was kept from the first to the last day, both included, in Paris", async () => {
    await keep({ title: "Too early", decidedAt: new Date("2026-12-07T22:59:00Z") });
    await keep({ title: "First minute", decidedAt: new Date("2026-12-07T23:00:00Z") });
    await keep({ title: "Last minute", decidedAt: new Date("2026-12-14T22:59:00Z") });
    await keep({ title: "Too late", decidedAt: new Date("2026-12-14T23:00:00Z") });
    await keep({ title: "Back in the inbox", state: "new", decidedAt: null });

    const { kept } = await load();
    expect(kept.map((item) => item.title)).toEqual(["First minute", "Last minute"]);
  });

  it("gives every kept item, beyond a page of the Retained page", async () => {
    const id = await keep();
    const [item] = await db.select().from(items);
    const [sheet] = await db.select().from(itemSheets);
    const more = Array.from({ length: 60 }, (_, index) => ({ ...item, id: id + index + 1, urlHash: `more-${index}`, title: `More ${index}` }));
    await db.insert(items).values(more);
    await db.insert(itemSheets).values(more.map((row) => ({ ...sheet, itemId: row.id })));

    expect((await load()).kept).toHaveLength(61);
  });

  it("gives the readjustments of the period, with their reason and its pull request", async () => {
    const log = section(await markdown("fr"), "Réajustements");
    expect(log).toContain("### 10 déc. 2026");
    expect(log).toContain("Plus de presse française ([Pull request nº 42](https://github.com/mat37dev/vigie/pull/42))");
    expect(log).toContain("1 source ajoutée : Presse");
    expect(log).not.toContain("Avant la période");
  });

  it("escapes what Markdown or a table would read as formatting, and never breaks a row", async () => {
    await keep(
      { title: "a | b [x](javascript:alert(1)) <b>*bold*</b> &lt; `code`\nnext", url: "https://example.com/a_(b)?q=<x>|y z" },
      { summary: "# not a title\n\n| not | a table |" },
    );
    const text = await markdown();
    const row = section(text, "Kept items").split("\n").find((line) => line.includes("bold"));
    expect(row).toMatch(
      /^\| \[a \\\| b \\\[x\\\]\(javascript:alert\(1\)\) \\<b\\>\\\*bold\\\*\\<\/b\\> \\&lt; \\`code\\` next\]\(https:\/\/example\.com\/a_%28b%29\?q=%3Cx%3E%7Cy%20z\) \|/,
    );
    expect(text).toContain("Summary in English: \\# not a title \\| not \\| a table \\|");
  });

  it("says so when there is nothing in the period", async () => {
    const text = await markdown("en", { from: "2026-11-01", to: "2026-11-02" });
    expect(section(text, "Kept items")).toContain("Nothing was kept over this period.");
    expect(text).toContain("No readjustment over this period.");
    expect(text).toContain("Nothing was discarded over this period.");
    expect(text).not.toContain("Sheets of the kept items");
  });

  it("says where the collected count comes from once the deletions of the filter weigh on it", async () => {
    expect(await markdown()).not.toContain("deleted after 90 days");
    expect(await markdown("en", { from: "2026-08-01", to: "2026-12-14" })).toContain("deleted after 90 days");
  });
});

describe("the CSV report", () => {
  it("is separated by semicolons with a byte order mark, one table after the other", async () => {
    await keep({ title: "Titre ; accentué", url: "https://example.com/first" });
    const text = await csv("fr");
    const lines = text.split("\r\n");

    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(lines).toContain("Collectées;1");
    expect(lines).toContain("Composants;1");
    expect(lines).toContain("Source;Catégorie;Langue;Push ou pull;Suivie par;Collectées;Mises de côté;Partagées;Écartées;Retenues;Expirées;Taux de rétention (%);Faible rendement;Retirée le;Écartées : Hors sujet;Écartées : Redondante;Écartées : Superficielle;Écartées : Dépassée;Écartées : Sans raison");
    expect(lines).toContain("Blog | officiel;Sources officielles;Anglais;Push;octocat;0;0;0;0;1;0;100;;;0;0;0;0;0");
    expect(text).toContain(
      '"Titre ; accentué";https://example.com/first;2026-12-09;2026-12-10;Blog | officiel;Anglais;Composants;Fort;5;"First line.\nSecond line.";Anglais;It changes our builds;"lwc, build";Member ada',
    );
    expect(lines).toContain("2026-12-10;Source ajoutée;Presse;;");
    expect(lines).toContain("2026-12-10;Raison;Pull request nº 42;Plus de presse française;https://github.com/mat37dev/vigie/pull/42");
  });

  it("never gives a formula to the spreadsheet", async () => {
    await keep({ title: "=HYPERLINK(1)" }, { summary: "@SUM(1;2)", impactNote: "-1+2" });
    const text = await csv();
    expect(text).toContain("'=HYPERLINK(1)");
    expect(text).toContain("\"'@SUM(1;2)\"");
    expect(text).toContain("'-1+2");
    expect(text).not.toMatch(/(^|[;\n])[=@]/);
  });
});

describe("what the report never holds", () => {
  it("is the excerpt, or an e-mail address", async () => {
    await keep();
    await keep({ title: "By nobody" }, { authorId: null });
    expect(JSON.stringify(await load())).not.toContain(EXCERPT);
    for (const locale of ["fr", "en"] as const) {
      for (const text of [await markdown(locale), await csv(locale)]) {
        expect(text).toContain("By nobody");
        expect(text).not.toContain(EXCERPT);
        expect(text).not.toContain("@example.com");
      }
    }
  });
});

describe("the preview", () => {
  it("shows the same document as HTML, to copy with its formatting", async () => {
    await keep({ title: "<script>alert(1)</script>", url: "https://example.com/first" });
    const blocks = reportDocument(await load(), { locale: "en", origin: ORIGIN, words: await words("en") });
    const markup = renderToStaticMarkup(createElement(ReportPreview, { blocks }));

    // Bordered, so that the table keeps its lines once pasted in a document.
    expect(markup).toContain('<table border="1"');
    expect(markup).toMatch(/<a href="https:\/\/example\.com\/first"[^>]*>&lt;script&gt;/);
    expect(markup).toContain('lang="en"');
    expect(markup).not.toContain("<h1");
  });
});

describe("the addresses", () => {
  it("carry the pack and the days asked for", () => {
    expect(reportPath("fr")).toBe("/fr/app/report");
    expect(reportPath("en", { pack: PACK })).toBe("/en/app/report?pack=salesforce");
    expect(reportFilePath("fr", "csv", { pack: PACK, ...PERIOD })).toBe(
      "/fr/app/report/csv?pack=salesforce&from=2026-12-08&to=2026-12-14",
    );
  });
});

describe("reportFileResponse", () => {
  const ask = (query: Record<string, string>, format: "csv" | "markdown" = "markdown", user: SessionUser | null = MEMBER) =>
    reportFileResponse(
      { db, getUser: async () => user },
      { format, locale: "fr", query: new URLSearchParams(query), now: NOW, origin: ORIGIN, words: () => words("fr") },
    );

  it("sends a visitor to the login page and reads nothing", async () => {
    const read = vi.fn(() => words("fr"));
    const response = await reportFileResponse(
      { db, getUser: async () => null },
      { format: "csv", locale: "fr", query: new URLSearchParams({ pack: PACK }), now: NOW, origin: ORIGIN, words: read },
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/fr/login");
    expect(await response.text()).toBe("");
    expect(read).not.toHaveBeenCalled();
  });

  it("runs from the first collection to today by default, and names the file after the period", async () => {
    await addItem(db, PACK, { collectedAt: new Date("2026-12-08T23:30:00Z") }); // 9 December in Paris
    const response = await ask({ pack: PACK });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="vigie-salesforce-report-2026-12-09-2026-12-15-fr.md"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).toContain("# Veille Salesforce FR");
  });

  it("sends the CSV as a file too", async () => {
    const response = await ask({ pack: PACK, ...PERIOD }, "csv");
    expect(response.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("Content-Disposition")).toContain("vigie-salesforce-report-2026-12-08-2026-12-14-fr.csv");
    expect([...new Uint8Array(await response.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("refuses a wrong period and an unknown pack", async () => {
    expect((await ask({ pack: PACK, from: "2026-02-30" })).status).toBe(400);
    expect((await ask({ pack: PACK, from: "2026-12-12", to: "2026-12-10" })).status).toBe(400);
    expect((await ask({ pack: "nope" })).status).toBe(404);
  });
});
