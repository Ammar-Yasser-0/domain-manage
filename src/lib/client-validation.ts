import type { ClientInput, ClientStatus } from "../types/client";

export type ClientValidationResult =
  | { ok: true; value: ClientInput }
  | { ok: false; field: string; message: string };

export type ClientPrivateNotesValidationResult =
  | { ok: true; value: { notes: string } }
  | { ok: false; field: string; message: string };

export function validateClientPrivateNotes(input: unknown): ClientPrivateNotesValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, field: "body", message: "Enter confidential notes." };
  }
  const notes = (input as Record<string, unknown>).notes;
  if (typeof notes !== "string" || notes.length > 20_000) {
    return { ok: false, field: "notes", message: "Confidential notes must be 20,000 characters or fewer." };
  }
  return { ok: true, value: { notes } };
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateClientInput(input: unknown): ClientValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, field: "body", message: "Enter client details." };
  }

  const body = input as Record<string, unknown>;
  const name = boundedText(body.name, 160);
  if (name === null || !name.trim()) {
    return { ok: false, field: "name", message: "Enter a client or company name." };
  }

  const contactPerson = boundedText(body.contactPerson, 160);
  const email = boundedText(body.email, 254);
  const phone = boundedText(body.phone, 80);
  const website = boundedText(body.website, 2048);
  const notes = boundedText(body.notes, 10_000);
  const status = body.status === undefined ? "active" : body.status;

  if (contactPerson === null || email === null || phone === null || website === null || notes === null) {
    return { ok: false, field: "body", message: "One or more client fields are too long." };
  }
  if (email && !EMAIL_PATTERN.test(email)) {
    return { ok: false, field: "email", message: "Enter a valid email address." };
  }
  if (website && !isSafeWebUrl(website)) {
    return { ok: false, field: "website", message: "Enter an HTTPS website address." };
  }
  if (status !== "active" && status !== "inactive") {
    return { ok: false, field: "status", message: "Choose active or inactive status." };
  }

  return {
    ok: true,
    value: {
      name: name.trim(),
      contactPerson: contactPerson.trim(),
      email: email.trim(),
      phone: phone.trim(),
      website: website.trim(),
      status: status as ClientStatus,
      notes,
    },
  };
}

export function isSafeWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function boundedText(value: unknown, maxLength: number): string | null {
  if (value === undefined || value === null) return "";
  return typeof value === "string" && value.length <= maxLength ? value : null;
}
