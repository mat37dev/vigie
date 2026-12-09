import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { USER_AGENT } from "@/collect/connectors";
import { checkTarget, guardedLookup } from "@/manual/address-guard";
import { extractTitle, fetchPageTitle, type TitleFetchDeps } from "@/manual/page-title";

describe("extractTitle", () => {
  it("prefers og:title to the title element", () => {
    const html = `<html><head><title>Site | Page</title><meta property="og:title" content="The article"></head></html>`;
    expect(extractTitle(html)).toBe("The article");
  });

  it("reads og:title whatever the order and quotes of its attributes, or with name instead of property", () => {
    expect(extractTitle(`<meta content='Single quotes' property='og:title' />`)).toBe("Single quotes");
    expect(extractTitle(`<META NAME="OG:TITLE" CONTENT="Upper case">`)).toBe("Upper case");
    expect(extractTitle(`<meta property=og:title content=Bare>`)).toBe("Bare");
  });

  it("ignores other meta tags and an empty og:title", () => {
    const html = `<meta property="og:description" content="No"><meta property="og:title" content="  "><title>Fallback</title>`;
    expect(extractTitle(html)).toBe("Fallback");
  });

  it("falls back to the title element, cleaned", () => {
    expect(extractTitle(`<title lang="fr">\n  Les   nouveaut&eacute;s\n  de l&#8217;&eacute;t&eacute; &amp; plus </title>`)).toBe(
      "Les nouveautés de l’été & plus",
    );
  });

  it("decodes the entities of og:title", () => {
    expect(extractTitle(`<meta property="og:title" content="R&amp;D &quot;Agentforce&quot; &#x2014; 2027">`)).toBe(
      'R&D "Agentforce" — 2027',
    );
  });

  it("cuts a long title to 300 characters", () => {
    const title = extractTitle(`<title>${"word ".repeat(100)}</title>`);
    expect(title).toHaveLength(300);
    expect(title?.endsWith("…")).toBe(true);
  });

  it("gives null for a page without a title, or with an empty one", () => {
    expect(extractTitle("<html><body><h1>Heading</h1></body></html>")).toBeNull();
    expect(extractTitle("<title>  </title>")).toBeNull();
    expect(extractTitle("")).toBeNull();
  });
});

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let server: Server;
let base: string;
let handler: Handler;
let requests: IncomingMessage[];

beforeAll(async () => {
  server = createServer((request, response) => {
    requests.push(request);
    handler(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  requests = [];
  handler = (_request, response) => response.end();
});

/** The tests reach a local server: the address checks are lifted, except where a test puts them back. */
const local: TitleFetchDeps = { check: () => undefined, lookup: undefined };

function html(body: string, type = "text/html; charset=utf-8"): Handler {
  return (_request, response) => {
    response.writeHead(200, { "Content-Type": type });
    response.end(body);
  };
}

describe("fetchPageTitle", () => {
  it("reads the title with the Vigie User-Agent, in one GET", async () => {
    handler = html(`<head><meta property="og:title" content="Hello &amp; welcome"></head>`);
    expect(await fetchPageTitle(`${base}/post`, local)).toBe("Hello & welcome");
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe("GET");
    expect(requests[0].headers["user-agent"]).toBe(USER_AGENT);
  });

  it("follows up to three redirects", async () => {
    handler = (request, response) => {
      const step = Number(request.url?.slice(1) || "0");
      if (step < 3) {
        response.writeHead(302, { Location: `/${step + 1}` });
        response.end();
      } else {
        html("<title>Arrived</title>")(request, response);
      }
    };
    expect(await fetchPageTitle(`${base}/0`, local)).toBe("Arrived");
    expect(requests.map((request) => request.url)).toEqual(["/0", "/1", "/2", "/3"]);
  });

  it("gives up after a fourth redirect", async () => {
    handler = (request, response) => {
      response.writeHead(301, { Location: `${request.url}x` });
      response.end();
    };
    expect(await fetchPageTitle(`${base}/r`, local)).toBeNull();
    expect(requests).toHaveLength(4);
  });

  it("checks every address of a redirect chain before requesting it", async () => {
    const firstOnly: TitleFetchDeps = { check: (target) => (target.href.startsWith(base) ? undefined : checkTarget(target)) };
    for (const location of ["http://169.254.169.254/latest/meta-data/", "http://localhost/", "http://[::1]/", "ftp://example.com/"]) {
      handler = (_request, response) => {
        response.writeHead(302, { Location: location });
        response.end();
      };
      expect(await fetchPageTitle(`${base}/start`, firstOnly), location).toBeNull();
    }
  });

  it("resolves host names through the guard when it connects", async () => {
    handler = html("<title>Should not be read</title>");
    const port = new URL(base).port;
    const lookup = guardedLookup((_hostname, _options, callback) => callback(null, [{ address: "127.0.0.1", family: 4 }]));
    expect(await fetchPageTitle(`http://intranet.example:${port}/`, { check: () => undefined, lookup })).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("refuses a local server with the default checks, without sending it anything", async () => {
    handler = html("<title>Secret</title>");
    expect(await fetchPageTitle(`${base}/`)).toBeNull();
    expect(await fetchPageTitle("http://127.0.0.1/")).toBeNull();
    expect(await fetchPageTitle("http://localhost/")).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it("refuses a response that is not HTML", async () => {
    handler = html(`{"title": "json"}`, "application/json");
    expect(await fetchPageTitle(`${base}/`, local)).toBeNull();
    handler = html("<title>No type</title>", "");
    expect(await fetchPageTitle(`${base}/`, local)).toBeNull();
  });

  it("accepts XHTML", async () => {
    handler = html("<title>XHTML</title>", "application/xhtml+xml");
    expect(await fetchPageTitle(`${base}/`, local)).toBe("XHTML");
  });

  it("gives null for an error status", async () => {
    handler = (_request, response) => {
      response.writeHead(404, { "Content-Type": "text/html" });
      response.end("<title>Not found</title>");
    };
    expect(await fetchPageTitle(`${base}/`, local)).toBeNull();
  });

  it("reads at most 1 MiB", async () => {
    const padding = "x".repeat(1024 * 1024);
    handler = html(`<title>Early</title>${padding}`);
    expect(await fetchPageTitle(`${base}/`, local)).toBe("Early");
    handler = html(`<!--${padding}--><title>Too late</title>`);
    expect(await fetchPageTitle(`${base}/`, local)).toBeNull();
  });

  it("inflates a compressed page", async () => {
    handler = (_request, response) => {
      response.writeHead(200, { "Content-Type": "text/html", "Content-Encoding": "gzip" });
      response.end(gzipSync("<title>Compressed</title>"));
    };
    expect(await fetchPageTitle(`${base}/`, local)).toBe("Compressed");
  });

  it("decodes the charset of the header or of the page", async () => {
    handler = (_request, response) => {
      response.writeHead(200, { "Content-Type": "text/html; charset=ISO-8859-1" });
      response.end(Buffer.from("<title>Caf\xe9</title>", "latin1"));
    };
    expect(await fetchPageTitle(`${base}/`, local)).toBe("Café");
    handler = (_request, response) => {
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end(Buffer.from('<meta charset="iso-8859-15"><title>\xc9t\xe9 \xa4</title>', "latin1"));
    };
    expect(await fetchPageTitle(`${base}/`, local)).toBe("Été €");
  });

  it("gives up after the time limit", async () => {
    handler = () => undefined; // never answers
    const started = Date.now();
    expect(await fetchPageTitle(`${base}/slow`, { ...local, timeoutMs: 200 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("gives null for an address that cannot be parsed", async () => {
    expect(await fetchPageTitle("not a url", local)).toBeNull();
  });
});
