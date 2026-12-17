import { isIPv4, isIPv6 } from "node:net";
import type { Request } from "express";

/** Expands an IPv6 address to its 8 groups, e.g. "2001:db8::1" → ["2001","db8","0",…,"1"]. */
function ipv6Groups(ip: string): string[] {
  let address = ip;
  // An embedded IPv4 tail (e.g. 64:ff9b::192.0.2.1) is the last two groups.
  const tail = address.match(/(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (tail) {
    const [a, b, c, d] = tail.split(".").map(Number) as [number, number, number, number];
    address = address.slice(0, -tail.length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", rest] = address.split("::");
  const left = head ? head.split(":") : [];
  if (rest === undefined) return left;
  const right = rest ? rest.split(":") : [];
  return [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
}

/**
 * The identity a client is rate-limited under.
 * IPv4 (including IPv4-mapped IPv6) is the address itself. IPv6 is grouped by /64, because a
 * client usually controls a whole /64 and could otherwise rotate addresses for a fresh bucket
 * on every request.
 */
export function rateLimitIdentity(ip: string | undefined): string {
  if (!ip) return "unknown";
  const address = ip.split("%")[0] ?? ip; // drop an IPv6 zone index such as %eth0
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (isIPv4(address)) return address;
  if (isIPv6(address)) {
    const prefix = ipv6Groups(address.toLowerCase())
      .slice(0, 4)
      .map((group) => group.replace(/^0+(?=.)/, ""));
    return `${prefix.join(":")}::/64`;
  }
  return address;
}

function isLoopback(address: string | undefined): boolean {
  if (!address) return false;
  return address === "::1" || /^(::ffff:)?127\./i.test(address);
}

/**
 * True for a request from a same-host peer (the Next.js proxy, D-25) that carries no
 * X-Forwarded-For. Its req.ip is then 127.0.0.1, so every such client shares one rate-limit
 * bucket. Expected for local curl; in production it means the proxy isn't setting the header.
 */
export function isUnforwardedLoopback(req: Pick<Request, "socket" | "headers">): boolean {
  return isLoopback(req.socket.remoteAddress) && !req.headers["x-forwarded-for"];
}
