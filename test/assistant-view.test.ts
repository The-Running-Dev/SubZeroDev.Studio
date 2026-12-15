// S25.6's rules for when Accept is offered, without a window.
import { describe, expect, it } from "vitest";
import type { Finding } from "../src/shared/contract.ts";
import { newErrors, whyNotAccepted } from "../src/ui/assistant.ts";

const finding = (severity: Finding["severity"], code: string, pointer: string, message = code): Finding => ({ stage: "schema", severity, code, message, location: { pointer } as Finding["location"] });

describe("Accept (S25.6)", () => {
  it("is offered for the revision asked, once the copy is checked and has no new error", () => {
    expect(whyNotAccepted(3, 3, [])).toBeNull();
  });

  it("is withheld, with the reason, after an edit, while the copy is checked, and when it cannot be", () => {
    expect(whyNotAccepted(3, 4, [])).toContain("campaign changed");
    expect(whyNotAccepted(3, null, [])).toContain("campaign changed");
    expect(whyNotAccepted(3, 3, "checking")).toContain("Checking");
    expect(whyNotAccepted(3, 3, "unchecked")).toContain("could not check");
  });

  it("never takes an internal error for one the campaign already had: the check did not run", () => {
    const lost: Finding = { stage: "internal", severity: "error", code: null, message: "The engine stopped.", location: null };
    expect(newErrors([lost], [lost])).toEqual([lost]);
    expect(whyNotAccepted(1, 1, newErrors([lost], [lost]))).toContain("could not check");
  });

  it("names a new error, and is not troubled by one the campaign already had or by a warning", () => {
    const old = finding("error", "a", "/x");
    const fresh = finding("error", "b", "/y", "The new one.");
    expect(newErrors([old], [old, finding("warning", "w", "/z")])).toEqual([]);
    expect(newErrors([old], [old, fresh])).toEqual([fresh]);
    expect(whyNotAccepted(1, 1, newErrors([], [fresh]))).toContain("The new one.");
  });
});
