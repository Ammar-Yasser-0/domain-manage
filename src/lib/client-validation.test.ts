import { describe, expect, it } from "vitest";
import { validateClientInput, validateClientPrivateNotes } from "./client-validation";

describe("client validation", () => {
  it("accepts bounded client contact data and validates HTTPS websites", () => {
    expect(validateClientInput({ name: "Acme", email: "ops@example.com", website: "https://example.com" })).toMatchObject({ ok: true });
    expect(validateClientInput({ name: "Acme", website: "javascript:alert(1)" })).toMatchObject({ ok: false, field: "website" });
    expect(validateClientInput({ name: "  " })).toMatchObject({ ok: false, field: "name" });
  });

  it("keeps general notes and encrypted notes on separate validation paths", () => {
    expect(validateClientInput({ name: "Acme", notes: "Public project context" })).toMatchObject({ ok: true, value: { notes: "Public project context" } });
    expect(validateClientPrivateNotes({ notes: "Sensitive synthetic note" })).toEqual({ ok: true, value: { notes: "Sensitive synthetic note" } });
    expect(validateClientPrivateNotes({ notes: "x".repeat(20_001) })).toMatchObject({ ok: false, field: "notes" });
  });
});
