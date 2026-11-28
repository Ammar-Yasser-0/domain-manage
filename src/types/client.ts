export type ClientStatus = "active" | "inactive";

export interface ClientInput {
  name: string;
  contactPerson: string;
  email: string;
  phone: string;
  website: string;
  status: ClientStatus;
  notes: string;
}

export interface ClientRecord extends ClientInput {
  id: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  domainCount: number;
  credentialCount: number;
  archivedCredentialCount: number;
  renewalHistoryCount: number;
}

export type ClientDeletionStrategy =
  | "keep-domains"
  | "keep-domains-delete-credentials"
  | "delete-associated-records";

export interface ClientDeletionPlan {
  strategy: ClientDeletionStrategy;
  replacementClientId?: string;
  expectedDomainCount: number;
  expectedCredentialCount: number;
  expectedRenewalHistoryCount: number;
}

export interface ClientPrivateNotes {
  notes: string;
}
