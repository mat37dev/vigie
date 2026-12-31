import { z } from "zod";
import { cleanExcerpt } from "@/collect/normalize";
import { type SecFilingsSourceConfig, secSubmissionsUrl } from "@/packs/schema";
import {
  type Connector,
  ConnectorError,
  type ConnectorDeps,
  type ConnectorResult,
  download,
  MAX_ENTRIES,
  type RawEntry,
} from "./http";

/**
 * The index of a large filer weighs a few megabytes (about 4.5 MB for the biggest banks), more than a feed
 * may: it has a limit of its own.
 */
export const SEC_MAX_BODY_BYTES = 20 * 1024 * 1024;

const TITLE_MAX = 300;

/** Names of the 8-K items, so that the excerpt says what the filing is about and the pack terms can match it. */
const EIGHT_K_ITEMS: Record<string, string> = {
  "1.01": "Entry into a Material Definitive Agreement",
  "1.02": "Termination of a Material Definitive Agreement",
  "1.03": "Bankruptcy or Receivership",
  "1.04": "Mine Safety",
  "1.05": "Material Cybersecurity Incidents",
  "2.01": "Completion of Acquisition or Disposition of Assets",
  "2.02": "Results of Operations and Financial Condition",
  "2.03": "Creation of a Direct Financial Obligation",
  "2.04": "Triggering Events That Accelerate or Increase a Direct Financial Obligation",
  "2.05": "Costs Associated with Exit or Disposal Activities",
  "2.06": "Material Impairments",
  "3.01": "Notice of Delisting or Failure to Satisfy a Continued Listing Rule",
  "3.02": "Unregistered Sales of Equity Securities",
  "3.03": "Material Modification to Rights of Security Holders",
  "4.01": "Changes in Registrant's Certifying Accountant",
  "4.02": "Non-Reliance on Previously Issued Financial Statements",
  "5.01": "Changes in Control of Registrant",
  "5.02": "Departure or Appointment of Directors or Certain Officers",
  "5.03": "Amendments to Articles of Incorporation or Bylaws; Change in Fiscal Year",
  "5.04": "Temporary Suspension of Trading Under Registrant's Employee Benefit Plans",
  "5.05": "Amendments to the Code of Ethics, or Waiver of a Provision of the Code of Ethics",
  "5.06": "Change in Shell Company Status",
  "5.07": "Submission of Matters to a Vote of Security Holders",
  "5.08": "Shareholder Director Nominations",
  "7.01": "Regulation FD Disclosure",
  "8.01": "Other Events",
  "9.01": "Financial Statements and Exhibits",
};

const column = z.array(z.unknown());

/** The part of the submissions index that is read: parallel columns, one row per filing, newest first. */
const submissionsSchema = z.object({
  name: z.string().optional(),
  filings: z.object({
    recent: z.object({
      accessionNumber: column,
      filingDate: column,
      form: column,
      reportDate: column.optional(),
      acceptanceDateTime: column.optional(),
      items: column.optional(),
      primaryDocDescription: column.optional(),
    }),
  }),
});

type Recent = z.output<typeof submissionsSchema>["filings"]["recent"];

const ACCESSION = /^\d{10}-\d{2}-\d{6}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The regulator asks automated clients to name a contact in their User-Agent. It must be an e-mail address or
 * an http(s) address, in printable ASCII without spaces, since it goes into a request header.
 */
function readContact(source: SecFilingsSourceConfig, deps: ConnectorDeps): string {
  const contact = (deps.env ?? process.env).SEC_CONTACT?.trim() ?? "";
  if (contact === "") throw new ConnectorError(source.id, "SEC_CONTACT is not set");
  const printable = /^[\x21-\x7e]+$/.test(contact);
  const email = /^[^@]+@[^@]+\.[^@]+$/.test(contact);
  const web = /^https?:\/\/[^/]+\.[^/]/.test(contact);
  if (!printable || !(email || web)) {
    throw new ConnectorError(source.id, "SEC_CONTACT must be an e-mail address or an http(s) address");
  }
  return contact;
}

/**
 * The User-Agent of the requests to the regulator. It leaves out the project's address: the regulator refuses
 * any User-Agent that mentions GitHub (HTTP 403, "undeclared automated tool"), whatever the rest says.
 */
export function secUserAgent(contact: string): string {
  return `Vigie/0.1 (${contact})`;
}

function statusHint(status: number): string | undefined {
  if (status === 403) return "refused by the SEC: check SEC_CONTACT";
  if (status === 404) return "no company with this CIK";
  return undefined;
}

function cell(values: unknown[] | undefined, index: number): string {
  const value = values?.[index];
  return typeof value === "string" ? value.trim() : "";
}

/** "Item 2.02 Results of Operations and Financial Condition; Item 9.01 ..." from "2.02,9.01". */
export function describeItems(items: string): string {
  return items
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "")
    .map((item) => (EIGHT_K_ITEMS[item] ? `Item ${item} ${EIGHT_K_ITEMS[item]}` : `Item ${item}`))
    .join("; ");
}

/** The acceptance time when it can be read, else the filing day at midnight UTC, else null. */
function filingTime(acceptance: string, filingDate: string): Date | null {
  const accepted = new Date(acceptance);
  if (acceptance !== "" && !Number.isNaN(accepted.getTime())) return accepted;
  if (DAY.test(filingDate)) {
    const day = new Date(`${filingDate}T00:00:00Z`);
    if (!Number.isNaN(day.getTime())) return day;
  }
  return null;
}

/** Link to the filing's index page, which lists its documents. */
export function filingIndexUrl(cik: string, accession: string): string {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${accession}-index.htm`;
}

function toEntries(source: SecFilingsSourceConfig, company: string, recent: Recent): ConnectorResult {
  const wanted = new Set(source.forms.map((form) => form.trim().toUpperCase()));
  const entries: RawEntry[] = [];
  let dropped = 0;
  recent.accessionNumber.forEach((_, index) => {
    const accession = cell(recent.accessionNumber, index);
    const form = cell(recent.form, index);
    const filingDate = cell(recent.filingDate, index);
    // A filing of another form is not wanted, which is no loss.
    if (!wanted.has(form.toUpperCase())) return;
    // A malformed row of a wanted form is skipped and counted; the other filings are still read.
    if (!ACCESSION.test(accession)) {
      dropped += 1;
      return;
    }

    const reportDate = cell(recent.reportDate, index);
    const day = [reportDate, filingDate].find((value) => DAY.test(value));
    const description = cell(recent.primaryDocDescription, index);
    // The description often only repeats the form ("10-Q"); it is added when it says more.
    const extra = description !== "" && description.toUpperCase() !== form.toUpperCase() ? `: ${description}` : "";
    const title = cleanExcerpt(`${company} files ${form}${day ? ` (${day})` : ""}${extra}`, TITLE_MAX);
    const items = cell(recent.items, index);

    entries.push({
      url: filingIndexUrl(source.cik, accession),
      title,
      excerpt: form.toUpperCase().startsWith("8-K") && items !== "" ? cleanExcerpt(describeItems(items)) : "",
      publishedAt: filingTime(cell(recent.acceptanceDateTime, index), filingDate),
      format: "filing",
    });
  });
  return { entries, dropped };
}

function newestFirst(a: RawEntry, b: RawEntry): number {
  if (a.publishedAt === null) return b.publishedAt === null ? 0 : 1;
  if (b.publishedAt === null) return -1;
  return b.publishedAt.getTime() - a.publishedAt.getTime();
}

/**
 * Reads a company's recent filings from the regulator's submissions index (one request per source and per
 * run, well within its fair-access rate) and keeps the forms the source asks for, newest first.
 */
export const secFilingsConnector: Connector = async (source, deps) => {
  if (source.type !== "sec-filings") throw new ConnectorError(source.id, `not a sec-filings source: ${source.type}`);
  const contact = readContact(source, deps);
  const { body, validators } = await download(source.id, secSubmissionsUrl(source.cik), deps, {
    headers: { "User-Agent": secUserAgent(contact), Accept: "application/json" },
    validators: deps.validators,
    maxBytes: SEC_MAX_BODY_BYTES,
    statusHint,
  });

  let parsed: z.output<typeof submissionsSchema>;
  try {
    parsed = submissionsSchema.parse(JSON.parse(body));
  } catch {
    throw new ConnectorError(source.id, "not a filings index");
  }

  const company = parsed.name?.trim() || source.name;
  const { entries, dropped } = toEntries(source, company, parsed.filings.recent);
  return { entries: entries.sort(newestFirst).slice(0, MAX_ENTRIES), dropped, validators };
};
