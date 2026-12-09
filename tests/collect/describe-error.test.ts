import { describe, expect, it } from "vitest";
import { describeError } from "@/collect/run";

describe("describeError", () => {
  it("describes a plain error by its message", () => {
    expect(describeError(new Error("HTTP 503"))).toBe("HTTP 503");
  });

  it("prefers the message of an error cause", () => {
    const wrapper = new Error("Failed query: insert into items values ($1)\nparams: secret", {
      cause: new Error('duplicate key value violates unique constraint "items_pkey"'),
    });
    expect(describeError(wrapper)).toBe('duplicate key value violates unique constraint "items_pkey"');
  });

  it("does not print the message of an error whose cause is not an error", () => {
    const wrapper = new Error("Failed query: select * from users where email = $1\nparams: a@example.com", {
      cause: "boom",
    });
    const text = describeError(wrapper);
    expect(text).toContain("Error");
    expect(text).not.toContain("select");
    expect(text).not.toContain("a@example.com");
  });

  it("does not print a driver-style message that carries the statement and its parameters", () => {
    const driver = new Error("Failed query: update sources set last_error = $1\nparams: token-123");
    driver.name = "DrizzleQueryError";
    const text = describeError(driver);
    expect(text).toContain("DrizzleQueryError");
    expect(text).not.toContain("update");
    expect(text).not.toContain("token-123");
    expect(text).not.toContain("params:");
  });

  it("names the error when the cause is not an error and the wrapper has a custom name", () => {
    const wrapper = Object.assign(new Error("whatever the wrapper says"), { name: "WrapperError", cause: 42 });
    expect(describeError(wrapper)).toContain("WrapperError");
    expect(describeError(wrapper)).not.toContain("whatever");
  });

  it("keeps the text on one line and at most 300 characters", () => {
    const text = describeError(new Error(`first\nsecond ${"x".repeat(400)}`));
    expect(text).not.toContain("\n");
    expect(text.length).toBeLessThanOrEqual(300);
  });

  it("describes a thrown value that is not an error", () => {
    expect(describeError("plain text")).toBe("plain text");
    expect(describeError(undefined)).toBe("undefined");
  });

  it("falls back to the error name for an empty message", () => {
    expect(describeError(new TypeError(""))).toBe("TypeError");
  });
});
