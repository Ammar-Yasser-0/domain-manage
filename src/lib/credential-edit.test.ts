import { describe, expect, it } from "vitest";
import { createCredentialEditInput } from "./credential-edit";
import type { CredentialRecord, CredentialSecretPresence } from "../types/credential";

const item: CredentialRecord = {
  id: "edc1774f-d93d-4d78-baba-35c70b784043",
  clientId: "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87",
  clientName: "Synthetic client",
  domainId: null,
  domainName: null,
  name: "Synthetic account",
  category: "custom",
  provider: "Synthetic provider",
  loginUrl: "https://example.invalid",
  expirationDate: null,
  publicCustomFields: [{ name: "Account ID", value: "synthetic-public-id" }],
  archivedAt: null,
  createdAt: "2026-10-27T12:00:00.000Z",
  updatedAt: "2026-10-27T12:00:00.000Z",
};

const presence: CredentialSecretPresence = {
  username: true,
  password: true,
  apiKey: true,
  accessToken: true,
  clientIdValue: true,
  clientSecret: true,
  confidentialNotes: true,
  confidentialCustomFieldNames: ["Recovery code"],
};

describe("credential edit input", () => {
  it("prefills metadata and saved-value markers but never confidential values", () => {
    const input = createCredentialEditInput(item, presence);

    expect(input).toMatchObject({
      name: "Synthetic account",
      username: "",
      password: "",
      apiKey: "",
      accessToken: "",
      clientIdValue: "",
      clientSecret: "",
      confidentialNotes: "",
      customFields: [
        { name: "Account ID", value: "synthetic-public-id", confidential: false },
        { name: "Recovery code", value: "", confidential: true },
      ],
    });
    expect(input.clearConfidentialFields).toEqual([]);
    expect(input.clearCustomFields).toEqual([]);
    expect(JSON.stringify(input)).not.toContain("synthetic-password");
    expect(JSON.stringify(input)).not.toContain("synthetic-recovery");
  });
});
