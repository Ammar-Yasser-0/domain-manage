import type {
  CredentialInput,
  CredentialRecord,
  CredentialSecretPresence,
} from "../types/credential.js";

export function createCredentialEditInput(
  item: CredentialRecord,
  presence: CredentialSecretPresence,
): CredentialInput {
  return {
    clientId: item.clientId,
    domainId: item.domainId,
    name: item.name,
    category: item.category,
    provider: item.provider,
    loginUrl: item.loginUrl,
    expirationDate: item.expirationDate,
    username: "",
    password: "",
    apiKey: "",
    accessToken: "",
    clientIdValue: "",
    clientSecret: "",
    confidentialNotes: "",
    customFields: [
      ...item.publicCustomFields.map((field) => ({ ...field, confidential: false })),
      ...presence.confidentialCustomFieldNames.map((name) => ({ name, value: "", confidential: true })),
    ],
    clearConfidentialFields: [],
    clearCustomFields: [],
  };
}
