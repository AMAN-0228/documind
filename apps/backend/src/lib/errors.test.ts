import { describe, expect, it } from "vitest";
import { describeError } from "./errors.ts";

describe("describeError", () => {
  it("uses the message, prefixed with the code when it doesn't mention it", () => {
    expect(describeError(new Error("boom"))).toBe("boom");
    expect(describeError(Object.assign(new Error("socket closed"), { code: "ECONNRESET" }))).toBe("ECONNRESET: socket closed");
    expect(describeError(Object.assign(new Error("connect ECONNREFUSED ::1:6379"), { code: "ECONNREFUSED" }))).toBe(
      "connect ECONNREFUSED ::1:6379",
    );
  });

  it("falls back to the code when the message is empty, as for a refused connection", () => {
    const refused = Object.assign(new AggregateError([new Error("a"), new Error("b")], ""), { code: "ECONNREFUSED" });
    expect(describeError(refused)).toBe("ECONNREFUSED");
    expect(describeError(new AggregateError([]))).toBe("AggregateError");
  });

  it("handles non-errors and caps the length", () => {
    expect(describeError("plain")).toBe("plain");
    expect(describeError({ some: "object" })).toBe("unknown error");
    expect(describeError(new Error("x".repeat(600)))).toHaveLength(500);
  });
});
