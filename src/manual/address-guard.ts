import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions } from "node:dns";
import { BlockList, isIP } from "node:net";

/*
 * The guard that keeps "fill the title from the page" from reaching anything but the public internet. A member
 * types the address, so without it the server could be made to read its own network: a database console on
 * localhost, a cloud metadata service on a link-local address, a router on a private one.
 */

/** Address ranges that are not on the public internet, or that wrap one that may not be. */
const DENIED_IPV4: [string, number][] = [
  ["0.0.0.0", 8], // "this network", 0.0.0.0 included
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // shared address space (carrier-grade NAT)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata services
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast included
];

const DENIED_IPV6: [string, number][] = [
  ["::", 96], // unspecified, loopback and the deprecated IPv4-compatible addresses
  ["64:ff9b::", 96], // NAT64, which wraps an IPv4 address
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard
  ["2001::", 32], // Teredo, which wraps an IPv4 address
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4, which wraps an IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (deprecated)
  ["ff00::", 8], // multicast
];

const denied = new BlockList();
for (const [network, prefix] of DENIED_IPV4) denied.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of DENIED_IPV6) denied.addSubnet(network, prefix, "ipv6");

/**
 * Whether an IP address is on the public internet. Anything that is not a plain IPv4 or IPv6 address is
 * refused. An IPv4 address mapped in IPv6 (`::ffff:127.0.0.1`) is checked as the IPv4 address it carries.
 */
export function isPublicAddress(address: string): boolean {
  // A zone (`fe80::1%eth0`) only exists on link-local addresses, and the block list would not match it.
  const plain = address.includes("%") ? address.slice(0, address.indexOf("%")) : address;
  const family = isIP(plain);
  if (family === 0) {
    return false;
  }
  return !denied.check(plain, family === 4 ? "ipv4" : "ipv6");
}

export class BlockedAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlockedAddressError";
  }
}

/** Host names that always mean this machine, whatever the resolver says. */
function isLocalName(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, "");
  return name === "localhost" || name.endsWith(".localhost");
}

/**
 * Checks an address before it is requested: http or https on the default port only, no local name, and a
 * public IP when the host is written as one. The URL parser has already turned the other ways of writing an
 * IPv4 address (`2130706433`, `0x7f.1`, `0177.0.0.1`) into the dotted form, so they are checked as such. A host
 * name is checked once resolved, when the connection is made (see `guardedLookup`). Throws on refusal.
 */
export function checkTarget(target: URL): void {
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new BlockedAddressError("only http and https");
  }
  // The parser empties the port when it is the default one of the scheme.
  if (target.port !== "") {
    throw new BlockedAddressError("only the default port");
  }
  const host = target.hostname.startsWith("[") ? target.hostname.slice(1, -1) : target.hostname;
  if (isLocalName(host)) {
    throw new BlockedAddressError("local host name");
  }
  if (isIP(host) !== 0 && !isPublicAddress(host)) {
    throw new BlockedAddressError("address not public");
  }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** The resolver the guard wraps; `dns.lookup` by default, a fake one in the tests. */
export type Resolver = (
  hostname: string,
  options: LookupAllOptions,
  callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

/**
 * A `lookup` for `http.request` that refuses a host as soon as one of its addresses is not public. It runs when
 * the connection is made, for every request of a redirect chain, so the address checked is the address used:
 * a host cannot answer a public address to a first lookup and a private one to the next.
 */
export function guardedLookup(resolve: Resolver = dnsLookup) {
  return (hostname: string, options: { family?: number | string; all?: boolean }, callback: LookupCallback): void => {
    const family = options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : (options.family as 0 | 4 | 6);
    resolve(hostname, { family: family ?? 0, all: true }, (error, addresses) => {
      if (error) {
        callback(error, []);
        return;
      }
      if (addresses.length === 0 || addresses.some((entry) => !isPublicAddress(entry.address))) {
        callback(new BlockedAddressError("address not public"), []);
        return;
      }
      if (options.all) {
        callback(null, addresses);
      } else {
        callback(null, addresses[0].address, addresses[0].family);
      }
    });
  };
}
