import type { LookupAddress } from "node:dns";
import { describe, expect, it } from "vitest";
import { BlockedAddressError, checkTarget, guardedLookup, isPublicAddress, type Resolver } from "@/manual/address-guard";

describe("isPublicAddress", () => {
  it.each([
    "93.184.215.14",
    "8.8.8.8",
    "1.1.1.1",
    "172.15.255.255", // just below 172.16.0.0/12
    "172.32.0.1", // just above it
    "100.63.255.255", // just below the shared address space
    "100.128.0.1",
    "169.253.255.255",
    "192.167.255.255",
    "223.255.255.255",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "2a00:1450:4007:80e::200e",
    "::ffff:8.8.8.8",
  ])("accepts the public address %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    // IPv4
    ["0.0.0.0", "unspecified"],
    ["0.1.2.3", "this network"],
    ["127.0.0.1", "loopback"],
    ["127.255.255.254", "loopback"],
    ["10.0.0.1", "private"],
    ["10.255.255.255", "private"],
    ["172.16.0.1", "private"],
    ["172.31.255.255", "private"],
    ["192.168.1.1", "private"],
    ["169.254.169.254", "link-local, cloud metadata"],
    ["169.254.0.1", "link-local"],
    ["100.64.0.1", "shared address space"],
    ["100.127.255.255", "shared address space"],
    ["192.0.0.170", "IETF protocol assignments"],
    ["192.0.2.1", "documentation"],
    ["198.18.0.1", "benchmarking"],
    ["198.51.100.7", "documentation"],
    ["203.0.113.9", "documentation"],
    ["224.0.0.1", "multicast"],
    ["239.255.255.250", "multicast"],
    ["240.0.0.1", "reserved"],
    ["255.255.255.255", "broadcast"],
    // IPv6
    ["::", "unspecified"],
    ["::1", "loopback"],
    ["0:0:0:0:0:0:0:1", "loopback, written in full"],
    ["fe80::1", "link-local"],
    ["fe80::1%eth0", "link-local with a zone"],
    ["febf:ffff::1", "link-local, end of the range"],
    ["fc00::1", "unique local"],
    ["fd12:3456:789a::1", "unique local"],
    ["fec0::1", "site-local"],
    ["ff02::1", "multicast"],
    ["2001:db8::1", "documentation"],
    ["64:ff9b::7f00:1", "NAT64 wrapping 127.0.0.1"],
    ["2002:7f00:1::1", "6to4 wrapping 127.0.0.1"],
    ["2001:0:4136:e378::1", "Teredo"],
    ["::127.0.0.1", "IPv4-compatible loopback"],
    // IPv4 mapped in IPv6
    ["::ffff:127.0.0.1", "mapped loopback"],
    ["::ffff:7f00:1", "mapped loopback, hexadecimal"],
    ["::ffff:10.0.0.1", "mapped private"],
    ["::ffff:a9fe:a9fe", "mapped metadata address"],
    ["::ffff:0.0.0.0", "mapped unspecified"],
    ["0:0:0:0:0:ffff:192.168.0.1", "mapped private, written in full"],
  ])("refuses %s (%s)", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["", "localhost", "example.com", "2130706433", "0x7f000001", "127.1", "1.2.3", "[::1]", "999.1.1.1", "::ffff:999.0.0.1"])(
    "refuses %j, which is not a plain IP address",
    (value) => {
      expect(isPublicAddress(value)).toBe(false);
    },
  );
});

describe("checkTarget", () => {
  const refused = (url: string) => expect(() => checkTarget(new URL(url)), url).toThrow(BlockedAddressError);
  const accepted = (url: string) => expect(() => checkTarget(new URL(url)), url).not.toThrow();

  it("accepts http and https on their default ports, with a host name or a public address", () => {
    accepted("https://example.com/post");
    accepted("http://example.com/post");
    accepted("https://example.com:443/post");
    accepted("http://example.com:80/post");
    accepted("https://93.184.215.14/");
    accepted("https://[2606:4700:4700::1111]/");
  });

  it("refuses other schemes and other ports", () => {
    refused("ftp://example.com/a");
    refused("file:///etc/passwd");
    refused("https://example.com:8443/");
    refused("http://example.com:443/");
    refused("https://example.com:80/");
    refused("http://example.com:22/");
  });

  it("refuses local names whatever they resolve to", () => {
    refused("http://localhost/");
    refused("http://LOCALHOST./");
    refused("http://admin.localhost/");
  });

  it("refuses non-public addresses in every form the URL parser accepts", () => {
    refused("http://127.0.0.1/");
    refused("http://2130706433/"); // decimal
    refused("http://0x7f000001/"); // hexadecimal
    refused("http://0x7f.1/"); // mixed
    refused("http://0177.0.0.1/"); // octal
    refused("http://127.1/"); // shortened
    refused("http://0/"); // 0.0.0.0
    refused("http://169.254.169.254/latest/meta-data/");
    refused("http://[::1]/");
    refused("http://[::]/");
    refused("http://[::ffff:127.0.0.1]/");
    refused("http://[::ffff:a00:1]/");
    refused("http://[fd00::1]/");
    refused("http://[fe80::1]/");
  });
});

function fakeResolver(answers: Record<string, string[]>, seen: unknown[] = []): Resolver {
  return (hostname, options, callback) => {
    seen.push(options);
    const list = answers[hostname];
    if (!list) {
      callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" }), []);
      return;
    }
    callback(
      null,
      list.map((address): LookupAddress => ({ address, family: address.includes(":") ? 6 : 4 })),
    );
  };
}

function lookupWith(resolver: Resolver, hostname: string, options: { all?: boolean; family?: number | string } = {}) {
  return new Promise<{ error: Error | null; address: unknown; family?: number }>((resolve) => {
    guardedLookup(resolver)(hostname, options, (error, address, family) => resolve({ error, address, family }));
  });
}

describe("guardedLookup", () => {
  const resolver = fakeResolver({
    "public.example": ["93.184.215.14", "2606:4700:4700::1111"],
    "private.example": ["10.0.0.5"],
    "mixed.example": ["93.184.215.14", "127.0.0.1"],
    "mapped.example": ["::ffff:192.168.0.10"],
    "metadata.example": ["169.254.169.254"],
    "v6local.example": ["fd00::5"],
    "empty.example": [],
    // A resolver that reads decimal or hexadecimal forms as IPv4 gives the dotted address back.
    "2130706433": ["127.0.0.1"],
  });

  it("gives the first public address, or all of them when asked", async () => {
    expect(await lookupWith(resolver, "public.example")).toEqual({ error: null, address: "93.184.215.14", family: 4 });
    const all = await lookupWith(resolver, "public.example", { all: true });
    expect(all.error).toBeNull();
    expect(all.address).toEqual([
      { address: "93.184.215.14", family: 4 },
      { address: "2606:4700:4700::1111", family: 6 },
    ]);
  });

  it.each(["private.example", "mixed.example", "mapped.example", "metadata.example", "v6local.example", "empty.example", "2130706433"])(
    "refuses %s",
    async (hostname) => {
      const { error } = await lookupWith(resolver, hostname);
      expect(error).toBeInstanceOf(BlockedAddressError);
    },
  );

  it("passes resolution errors on", async () => {
    const { error } = await lookupWith(resolver, "missing.example");
    expect(error?.message).toContain("ENOTFOUND");
  });

  it("asks the resolver for every address, in the family requested", async () => {
    const seen: unknown[] = [];
    const watching = fakeResolver({ "public.example": ["93.184.215.14"] }, seen);
    await lookupWith(watching, "public.example", { family: 4 });
    await lookupWith(watching, "public.example", { family: "IPv6" });
    await lookupWith(watching, "public.example");
    expect(seen).toEqual([
      { family: 4, all: true },
      { family: 6, all: true },
      { family: 0, all: true },
    ]);
  });
});
