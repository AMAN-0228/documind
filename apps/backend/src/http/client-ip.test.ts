import { describe, expect, it } from "vitest";
import express, { type Express, type Request } from "express";
import { isUnforwardedFromTrustedProxy, rateLimitIdentity } from "./client-ip.ts";

describe("rateLimitIdentity", () => {
  it("keeps IPv4 addresses as they are", () => {
    expect(rateLimitIdentity("203.0.113.7")).toBe("203.0.113.7");
  });

  it("unwraps IPv4-mapped IPv6", () => {
    expect(rateLimitIdentity("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitIdentity("::FFFF:127.0.0.1")).toBe("127.0.0.1");
  });

  it("groups IPv6 addresses by /64", () => {
    expect(rateLimitIdentity("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(rateLimitIdentity("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(rateLimitIdentity("2001:db8:1:2:ffff::9")).toBe("2001:db8:1:2::/64");
  });

  it("gives addresses rotated within one /64 the same identity", () => {
    const a = rateLimitIdentity("2001:0db8:0001:0002:1111:2222:3333:4444");
    const b = rateLimitIdentity("2001:db8:1:2:5555:6666:7777:8888");
    expect(a).toBe(b);
  });

  it("separates different /64s", () => {
    expect(rateLimitIdentity("2001:db8:1:2::1")).not.toBe(rateLimitIdentity("2001:db8:1:3::1"));
  });

  it("handles compressed prefixes, zone indexes and an embedded IPv4 tail", () => {
    expect(rateLimitIdentity("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitIdentity("::1")).toBe("0:0:0:0::/64");
    expect(rateLimitIdentity("fe80::1%en0")).toBe("fe80:0:0:0::/64");
    expect(rateLimitIdentity("64:ff9b::192.0.2.1")).toBe("64:ff9b:0:0::/64");
  });

  it("falls back to 'unknown' without an address", () => {
    expect(rateLimitIdentity(undefined)).toBe("unknown");
  });
});

describe("isUnforwardedFromTrustedProxy", () => {
  const appTrusting = (trust: string[] | number) => {
    const app = express();
    app.set("trust proxy", trust);
    return app;
  };
  const req = (app: Express, remoteAddress: string, xff?: string) =>
    ({ app, socket: { remoteAddress }, headers: xff ? { "x-forwarded-for": xff } : {} }) as unknown as Pick<
      Request,
      "socket" | "headers" | "app"
    >;

  it("flags a loopback peer without X-Forwarded-For under the default setting", () => {
    const app = appTrusting(["loopback"]);
    expect(isUnforwardedFromTrustedProxy(req(app, "127.0.0.1"))).toBe(true);
    expect(isUnforwardedFromTrustedProxy(req(app, "::1"))).toBe(true);
    expect(isUnforwardedFromTrustedProxy(req(app, "::ffff:127.0.0.1"))).toBe(true);
  });

  it("flags a proxy on another host when its subnet is trusted", () => {
    const app = appTrusting(["loopback", "10.0.0.0/8"]);
    expect(isUnforwardedFromTrustedProxy(req(app, "10.1.2.3"))).toBe(true);
    expect(isUnforwardedFromTrustedProxy(req(app, "10.1.2.3", "203.0.113.7"))).toBe(false);
  });

  it("flags any peer without X-Forwarded-For when a hop count is trusted", () => {
    expect(isUnforwardedFromTrustedProxy(req(appTrusting(1), "198.51.100.4"))).toBe(true);
    expect(isUnforwardedFromTrustedProxy(req(appTrusting(0), "127.0.0.1"))).toBe(false);
  });

  it("does not flag a forwarded request or an untrusted peer", () => {
    const app = appTrusting(["loopback"]);
    expect(isUnforwardedFromTrustedProxy(req(app, "127.0.0.1", "203.0.113.7"))).toBe(false);
    expect(isUnforwardedFromTrustedProxy(req(app, "203.0.113.7"))).toBe(false);
  });
});
