import { describe, expect, it } from "vitest";
import { validateCredentialInput } from "./credential-validation";

describe("credential input validation", () => {
  const valid = {
    clientId: "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87", domainId: null, name: "Synthetic staging account",
    category: "database", provider: "Synthetic provider", loginUrl: "https://example.invalid/login",
    password: "synthetic-only-value", customFields: [{ name: "Recovery code", value: "synthetic", confidential: true }],
  };

  it("accepts synthetic confidential fields and separates field confidentiality", () => {
    expect(validateCredentialInput(valid)).toMatchObject({ ok: true, value: { password: "synthetic-only-value", customFields: [{ confidential: true }] } });
  });

  it("accepts explicit saved-field clearing commands", () => {
    expect(validateCredentialInput({
      ...valid,
      clearConfidentialFields: ["password", "confidentialNotes"],
      clearCustomFields: ["Recovery code"],
    })).toMatchObject({
      ok: true,
      value: {
        clearConfidentialFields: ["password", "confidentialNotes"],
        clearCustomFields: ["Recovery code"],
      },
    });
  });

  it("rejects invalid client/domain links, unsafe URLs, and duplicate custom field names", () => {
    expect(validateCredentialInput({ ...valid, clientId: "bad" })).toMatchObject({ ok: false, field: "clientId" });
    expect(validateCredentialInput({ ...valid, domainId: "bad" })).toMatchObject({ ok: false, field: "domainId" });
    expect(validateCredentialInput({ ...valid, loginUrl: "javascript:alert(1)" })).toMatchObject({ ok: false, field: "loginUrl" });
    expect(validateCredentialInput({ ...valid, customFields: [
      { name: "Token", value: "one", confidential: true }, { name: "token", value: "two", confidential: false },
    ] })).toMatchObject({ ok: false, field: "customFields" });
    expect(validateCredentialInput({ ...valid, clearConfidentialFields: ["password", "password"] })).toMatchObject({ ok: false, field: "clearConfidentialFields" });
    expect(validateCredentialInput({ ...valid, clearConfidentialFields: ["encryptedPayload"] })).toMatchObject({ ok: false, field: "clearConfidentialFields" });
    expect(validateCredentialInput({ ...valid, clearCustomFields: ["Recovery", "recovery"] })).toMatchObject({ ok: false, field: "clearCustomFields" });
  });
});
