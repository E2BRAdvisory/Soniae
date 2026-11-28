import { describe, expect, it } from "vitest";
import { ERROR_CODES, errorCode, messageForCode, toAppError, userMessage } from "./errors";

describe("toAppError", () => {
  it("reads code and message from err.cause", () => {
    const err = Object.assign(new Error("x"), {
      cause: { code: "project_locked", message: "locked" },
    });
    expect(toAppError(err)).toEqual({ code: "project_locked", message: "locked" });
  });

  it("reads retryAfterSeconds", () => {
    const err = { cause: { code: "rate_limited", message: "slow", retryAfterSeconds: 12 } };
    expect(toAppError(err).retryAfterSeconds).toBe(12);
    expect(userMessage(err)).toContain("12 s");
  });

  it("maps unknown codes and plain errors to internal", () => {
    expect(errorCode({ cause: { code: "weird" } })).toBe("internal");
    expect(toAppError(new Error("boom"))).toEqual({ code: "internal", message: "boom" });
    expect(toAppError("text").code).toBe("internal");
    expect(toAppError(null).code).toBe("internal");
  });
});

describe("messageForCode", () => {
  it("has a non-empty Italian message for every code", () => {
    for (const code of ERROR_CODES) expect(messageForCode(code).length).toBeGreaterThan(10);
  });
});
