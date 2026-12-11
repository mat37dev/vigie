import { readFileSync } from "node:fs";
import { desc, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPack } from "@/collect/check";
import { connectors, ConnectorError, secFilingsConnector } from "@/collect/connectors";
import type { ConnectorDeps } from "@/collect/connectors";
import { describeItems, filingIndexUrl, secUserAgent } from "@/collect/connectors/sec-filings";
import { runCollect } from "@/collect/run";
import { syncPacks } from "@/collect/sync";
import { items, sources } from "@/db/schema";
import type { SecFilingsSourceConfig } from "@/packs/schema";
import { closeTestDb, createTestDb } from "../helpers/db";
import { makePack } from "../helpers/packs";

const NOW = new Date("2026-12-08T12:00:00Z");
const CONTACT = "watch@example.org";

const source: SecFilingsSourceConfig = {
  id: "salesforce-filings",
  name: "Salesforce filings",
  type: "sec-filings",
  cik: "0001108524",
  forms: ["8-K", "10-Q", "10-K"],
  lang: "en",
  category: "official",
  method: "pull",
  owner: "someone",
  filter: "all",
};

/** The submissions index of Salesforce as served on 2026-12-09, cut to its 25 most recent filings. */
const recorded = readFileSync(new URL("../fixtures/sec/submissions.json", import.meta.url), "utf8");

type Call = { url: string; init?: RequestInit };

function serving(body: string, status = 200, env: Record<string, string | undefined> = { SEC_CONTACT: CONTACT }) {
  const calls: Call[] = [];
  const deps: ConnectorDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(body, { status });
    }) as typeof fetch,
    now: () => NOW,
    env,
  };
  return { deps, calls };
}

/** A submissions index with the given rows; missing columns are filled with empty strings. */
function index(rows: Record<string, string>[], name = "Example Corp"): string {
  const keys = ["accessionNumber", "filingDate", "reportDate", "acceptanceDateTime", "form", "items", "primaryDocDescription"];
  const recent = Object.fromEntries(keys.map((key) => [key, rows.map((row) => row[key] ?? "")]));
  return JSON.stringify({ cik: "1108524", name, filings: { recent, files: [] } });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("secFilingsConnector", () => {
  it("is the connector of the sec-filings type", () => {
    expect(connectors["sec-filings"]).toBe(secFilingsConnector);
  });

  it("turns each filing of a wanted form into an entry, newest first", async () => {
    const { deps } = serving(recorded);
    const { entries } = await secFilingsConnector(source, deps);

    expect(entries).toEqual([
      {
        title: "Salesforce, Inc. files 10-Q (2026-10-31)",
        url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000260/0001108524-26-000260-index.htm",
        excerpt: "",
        publishedAt: new Date("2026-12-02T23:25:09.000Z"),
        format: "filing",
      },
      {
        title: "Salesforce, Inc. files 8-K (2026-12-02)",
        url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000258/0001108524-26-000258-index.htm",
        excerpt: "Item 2.02 Results of Operations and Financial Condition; Item 9.01 Financial Statements and Exhibits",
        publishedAt: new Date("2026-12-02T21:06:37.000Z"),
        format: "filing",
      },
      {
        title: "Salesforce, Inc. files 8-K (2026-10-20)",
        // Filed by an agent: the accession number starts with the agent's CIK, the folder is still the company's.
        url: "https://www.sec.gov/Archives/edgar/data/1108524/000119312526425881/0001193125-26-425881-index.htm",
        excerpt: "Item 7.01 Regulation FD Disclosure; Item 9.01 Financial Statements and Exhibits",
        publishedAt: new Date("2026-10-20T13:16:53.000Z"),
        format: "filing",
      },
      {
        title: "Salesforce, Inc. files 10-K (2026-01-31)",
        url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000060/0001108524-26-000060-index.htm",
        excerpt: "",
        publishedAt: new Date("2026-03-02T21:24:59.000Z"),
        format: "filing",
      },
    ]);
  });

  it("keeps only the forms of the source, ignoring case, and adds a description that says more than the form", async () => {
    const { deps } = serving(recorded);
    const { entries } = await secFilingsConnector({ ...source, forms: ["s-8"] }, deps);

    expect(entries.map((entry) => entry.title)).toEqual([
      "Salesforce, Inc. files S-8 (2026-12-03)",
      "Salesforce, Inc. files S-8 (2026-11-02): EX-FILING FEES",
      "Salesforce, Inc. files S-8 (2026-11-02): EX-FILING FEES",
    ]);
    // An S-8 is not an 8-K: its items, if any, are not an excerpt.
    expect(entries.every((entry) => entry.excerpt === "")).toBe(true);
  });

  it("does not take an amendment for the form it amends", async () => {
    const body = index([
      { accessionNumber: "0000000001-26-000002", form: "8-K/A", filingDate: "2026-12-01", items: "5.02" },
      { accessionNumber: "0000000001-26-000001", form: "8-K", filingDate: "2026-11-30", items: "8.01" },
    ]);
    expect((await secFilingsConnector(source, serving(body).deps)).entries.map((entry) => entry.title)).toEqual([
      "Example Corp files 8-K (2026-11-30)",
    ]);

    const { entries: amended } = await secFilingsConnector({ ...source, forms: ["8-K/A"] }, serving(body).deps);
    expect(amended).toMatchObject([
      { title: "Example Corp files 8-K/A (2026-12-01)", excerpt: "Item 5.02 Departure or Appointment of Directors or Certain Officers" },
    ]);
  });

  it("dates a filing without acceptance time by its filing day and titles it with that day without report date", async () => {
    const body = index([{ accessionNumber: "0000000001-26-000001", form: "10-K", filingDate: "2026-11-30" }]);
    const { entries: [entry] } = await secFilingsConnector(source, serving(body).deps);

    expect(entry).toMatchObject({
      title: "Example Corp files 10-K (2026-11-30)",
      publishedAt: new Date("2026-11-30T00:00:00Z"),
    });
  });

  it("skips malformed rows of a wanted form, counts them as dropped, and keeps the others", async () => {
    const body = index([
      { accessionNumber: "not-an-accession", form: "8-K", filingDate: "2026-12-01" },
      { accessionNumber: "", form: "8-K", filingDate: "2026-12-01" },
      // A form the source does not ask for is not a loss, whatever its accession number.
      { accessionNumber: "not-an-accession", form: "4", filingDate: "2026-12-01" },
      { accessionNumber: "0000000001-26-000001", form: "8-K", filingDate: "nonsense", acceptanceDateTime: "nonsense" },
    ]);
    const { entries, dropped } = await secFilingsConnector(source, serving(body).deps);

    expect(dropped).toBe(2);

    expect(entries).toEqual([
      {
        title: "Example Corp files 8-K",
        url: "https://www.sec.gov/Archives/edgar/data/1108524/000000000126000001/0000000001-26-000001-index.htm",
        excerpt: "",
        publishedAt: null,
        format: "filing",
      },
    ]);
  });

  it("falls back to the source name when the index has no company name", async () => {
    const body = JSON.stringify({
      filings: { recent: { accessionNumber: ["0000000001-26-000001"], filingDate: ["2026-12-01"], form: ["8-K"] } },
    });
    const { entries: [entry] } = await secFilingsConnector(source, serving(body).deps);

    expect(entry.title).toBe("Salesforce filings files 8-K (2026-12-01)");
  });

  it("returns the 50 newest filings", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      accessionNumber: `0000000001-26-${String(i).padStart(6, "0")}`,
      form: "8-K",
      filingDate: "2026-11-01",
      acceptanceDateTime: new Date(Date.UTC(2026, 9, 1 + i)).toISOString(),
    }));
    const { entries } = await secFilingsConnector(source, serving(index(rows)).deps);

    expect(entries).toHaveLength(50);
    expect(entries[0].publishedAt).toEqual(new Date(Date.UTC(2026, 9, 60)));
    expect(entries[49].publishedAt).toEqual(new Date(Date.UTC(2026, 9, 11)));
  });

  it("asks the official endpoint once, naming the contact in the User-Agent", async () => {
    const { deps, calls } = serving(recorded);
    await secFilingsConnector(source, deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://data.sec.gov/submissions/CIK0001108524.json");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["User-Agent"]).toBe("Vigie/0.1 (watch@example.org)");
    expect(headers.Accept).toBe("application/json");
  });

  it("reads the contact from the environment when none is given", async () => {
    vi.stubEnv("SEC_CONTACT", " https://watch.example.org/contact ");
    const { deps, calls } = serving(recorded, 200, undefined);
    delete deps.env;
    await secFilingsConnector(source, deps);

    expect((calls[0].init?.headers as Record<string, string>)["User-Agent"]).toBe(
      "Vigie/0.1 (https://watch.example.org/contact)",
    );
  });

  it("fails without a request when SEC_CONTACT is not set", async () => {
    for (const env of [{}, { SEC_CONTACT: "" }, { SEC_CONTACT: "   " }]) {
      const { deps, calls } = serving(recorded, 200, env);
      const error = await secFilingsConnector(source, deps).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConnectorError);
      expect((error as ConnectorError).message).toBe("SEC_CONTACT is not set");
      expect((error as ConnectorError).sourceId).toBe("salesforce-filings");
      expect(calls).toHaveLength(0);
    }
  });

  it("rejects a contact that is neither an e-mail address nor a web address", async () => {
    for (const contact of ["someone", "watch at example.org", "ftp://example.org", "a@b.org\r\nX-Other: 1"]) {
      const { deps, calls } = serving(recorded, 200, { SEC_CONTACT: contact });

      await expect(secFilingsConnector(source, deps)).rejects.toThrow(
        "SEC_CONTACT must be an e-mail address or an http(s) address",
      );
      expect(calls).toHaveLength(0);
    }
  });

  it("explains the HTTP errors that have a likely cause", async () => {
    await expect(secFilingsConnector(source, serving("Not found", 404).deps)).rejects.toThrow(
      "HTTP 404 (no company with this CIK)",
    );
    await expect(secFilingsConnector(source, serving("Denied", 403).deps)).rejects.toThrow(
      "HTTP 403 (refused by the SEC: check SEC_CONTACT)",
    );
    const error = await secFilingsConnector(source, serving("Oops", 503).deps).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect((error as ConnectorError).message).toBe("HTTP 503");
  });

  it("fails on a body that is not a filings index", async () => {
    for (const body of ["<html>maintenance</html>", "{}", JSON.stringify({ filings: { recent: { form: "8-K" } } })]) {
      await expect(secFilingsConnector(source, serving(body).deps)).rejects.toThrow("not a filings index");
    }
  });

  it("accepts an index larger than a feed may be", async () => {
    const padded = recorded.replace('"name"', `"padding": "${"x".repeat(6 * 1024 * 1024)}", "name"`);
    const { entries } = await secFilingsConnector(source, serving(padded).deps);

    expect(entries).toHaveLength(4);
  });

  it("wraps a network failure", async () => {
    const deps: ConnectorDeps = {
      fetch: (async () => {
        throw new TypeError("fetch failed", { cause: new Error("getaddrinfo ENOTFOUND data.sec.gov") });
      }) as typeof fetch,
      now: () => NOW,
      env: { SEC_CONTACT: CONTACT },
    };

    await expect(secFilingsConnector(source, deps)).rejects.toThrow("network error: getaddrinfo ENOTFOUND data.sec.gov");
  });
});

describe("sec-filings helpers", () => {
  it("names the 8-K items it knows and keeps the number of the others", () => {
    expect(describeItems("1.01, 2.03 ,9.01")).toBe(
      "Item 1.01 Entry into a Material Definitive Agreement; Item 2.03 Creation of a Direct Financial Obligation; " +
        "Item 9.01 Financial Statements and Exhibits",
    );
    expect(describeItems("6.05,")).toBe("Item 6.05");
  });

  it("links the index page of a filing in the company's folder", () => {
    expect(filingIndexUrl("0000320193", "0000320193-26-000123")).toBe(
      "https://www.sec.gov/Archives/edgar/data/320193/000032019326000123/0000320193-26-000123-index.htm",
    );
  });

  it("never mentions the project's host in the User-Agent, which the regulator refuses", () => {
    expect(secUserAgent(CONTACT).toLowerCase()).not.toContain("github");
  });
});

describe("collecting a sec-filings source", () => {
  it("stores the recent filings through the usual pipeline: filter, age limit, duplicates, source status", async () => {
    const db = await createTestDb();
    try {
      const wanted = { ...source, forms: [...source.forms, "S-8"], filter: "terms" as const };
      const pack = makePack("crm", [wanted], ["results of operations", "10-Q"]);
      const deps = {
        connectors,
        fetch: (async () => new Response(recorded)) as typeof fetch,
        now: () => NOW,
      };
      vi.stubEnv("SEC_CONTACT", CONTACT);
      await syncPacks(db, [pack], NOW);

      const first = await runCollect(db, [pack], deps);
      // Four filings are older than 14 days; of the others, the S-8 matches no term.
      expect(first.sources).toEqual([
        { id: "crm/salesforce-filings", status: "ok", fetched: 7, inserted: 2, filtered: 1, duplicates: 0, known: 0, tooOld: 4, dropped: 0 },
      ]);
      const stored = await db
        .select({ url: items.url, title: items.title, state: items.state, publishedAt: items.publishedAt, format: items.format })
        .from(items)
        .orderBy(desc(items.publishedAt));
      expect(stored).toEqual([
        {
          url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000262/0001108524-26-000262-index.htm",
          title: "Salesforce, Inc. files S-8 (2026-12-03)",
          state: "filtered",
          publishedAt: new Date("2026-12-02T23:30:11.000Z"),
          format: "filing",
        },
        {
          url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000260/0001108524-26-000260-index.htm",
          title: "Salesforce, Inc. files 10-Q (2026-10-31)",
          state: "new",
          publishedAt: new Date("2026-12-02T23:25:09.000Z"),
          format: "filing",
        },
        {
          url: "https://www.sec.gov/Archives/edgar/data/1108524/000110852426000258/0001108524-26-000258-index.htm",
          title: "Salesforce, Inc. files 8-K (2026-12-02)",
          state: "new",
          publishedAt: new Date("2026-12-02T21:06:37.000Z"),
          format: "filing",
        },
      ]);
      const [row] = await db.select().from(sources).where(eq(sources.id, "crm/salesforce-filings"));
      expect(row).toMatchObject({ type: "sec-filings", url: "https://data.sec.gov/submissions/CIK0001108524.json" });

      const second = await runCollect(db, [pack], deps);
      expect(second.sources[0]).toMatchObject({ status: "ok", inserted: 0, filtered: 0, duplicates: 0, known: 3 });

      vi.stubEnv("SEC_CONTACT", "");
      const failed = await runCollect(db, [pack], deps);
      expect(failed.sources[0]).toMatchObject({ status: "error", error: "SEC_CONTACT is not set" });
      const [afterFailure] = await db.select().from(sources).where(eq(sources.id, "crm/salesforce-filings"));
      expect(afterFailure).toMatchObject({ lastStatus: "error", lastError: "SEC_CONTACT is not set" });
    } finally {
      await closeTestDb(db);
    }
  });
});

describe("packs:check with a sec-filings source", () => {
  it("reports the filings like the entries of a feed, and the missing contact as an error", async () => {
    const pack = makePack("crm", [source, { ...source, id: "terms-only", filter: "terms" }], ["results of operations"]);
    const fetchRecorded = (async () => new Response(recorded)) as typeof fetch;

    vi.stubEnv("SEC_CONTACT", CONTACT);
    const rows = await checkPack(pack, { connectors, fetch: fetchRecorded, now: () => NOW });
    const newest = new Date("2026-12-02T23:25:09.000Z");
    expect(
      rows.map(({ status, entries, newest, newItems, filtered, tooOld, dropped }) => ({ status, entries, newest, newItems, filtered, tooOld, dropped })),
    ).toEqual([
      { status: "ok", entries: 4, newest, newItems: 2, filtered: 0, tooOld: 2, dropped: 0 },
      { status: "ok", entries: 4, newest, newItems: 1, filtered: 1, tooOld: 2, dropped: 0 },
    ]);

    vi.stubEnv("SEC_CONTACT", undefined);
    const [failed] = await checkPack(makePack("crm", [source]), { connectors, fetch: fetchRecorded, now: () => NOW });
    expect(failed).toMatchObject({ status: "error", error: "SEC_CONTACT is not set", entries: 0 });
  });
});
