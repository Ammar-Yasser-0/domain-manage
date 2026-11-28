export const credentialCategories = [
  "website-cms",
  "hosting",
  "domain-registrar",
  "dns-cloudflare",
  "api-access",
  "database",
  "email-smtp",
  "vps-ssh",
  "ftp-sftp",
  "cloud-services",
  "payment-gateways",
  "crm-third-party",
  "custom",
] as const;

export type CredentialCategory = (typeof credentialCategories)[number];

export const credentialSecretFields = [
  "username",
  "password",
  "apiKey",
  "accessToken",
  "clientIdValue",
  "clientSecret",
  "confidentialNotes",
] as const;

export type CredentialSecretField = (typeof credentialSecretFields)[number];

export type CredentialSecretPresence = Record<CredentialSecretField, boolean> & {
  confidentialCustomFieldNames: string[];
};

export interface CustomCredentialField {
  name: string;
  value: string;
  confidential: boolean;
}

export interface CredentialInput {
  clientId: string;
  domainId: string | null;
  name: string;
  category: CredentialCategory;
  provider: string;
  loginUrl: string;
  expirationDate: string | null;
  username: string;
  password: string;
  apiKey: string;
  accessToken: string;
  clientIdValue: string;
  clientSecret: string;
  confidentialNotes: string;
  customFields: CustomCredentialField[];
  clearConfidentialFields?: CredentialSecretField[];
  clearCustomFields?: string[];
}

export interface CredentialRecord {
  id: string;
  clientId: string;
  clientName: string;
  domainId: string | null;
  domainName: string | null;
  name: string;
  category: CredentialCategory;
  provider: string;
  loginUrl: string;
  expirationDate: string | null;
  publicCustomFields: Array<{ name: string; value: string }>;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialSecrets {
  username: string;
  password: string;
  apiKey: string;
  accessToken: string;
  clientIdValue: string;
  clientSecret: string;
  confidentialNotes: string;
  confidentialCustomFields: Array<{ name: string; value: string }>;
}

export interface CredentialMutationResponse {
  item: CredentialRecord;
}

export interface CredentialSecretsResponse {
  item: CredentialRecord;
  secrets: CredentialSecrets;
  customFields: CustomCredentialField[];
}
