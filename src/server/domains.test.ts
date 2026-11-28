import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./http";
import { createDomain, permanentlyDeleteDomain, renewDomain, updateDomain } from "./domains";

const { databaseQuery, databaseTransaction } = vi.hoisted(() => ({ databaseQuery: vi.fn(), databaseTransaction: vi.fn() }));

vi.mock("./db", () => ({
  getSql: () => ({ query: databaseQuery, transaction: databaseTransaction }),
}));

describe("domain database operations", () => {
  beforeEach(() => {
    databaseQuery.mockReset();
    databaseTransaction.mockReset();
  });

  it("uses parameterized values when creating a domain", async () => {
    databaseQuery.mockResolvedValueOnce([
      {
        id: "2a27b9a9-85f7-42a4-9c18-f32943c06d0c",
        domain_name: "example.com",
        expiration_date: "2028-02-29",
        created_at: "2026-10-27T12:00:00.000Z",
        updated_at: "2026-10-27T12:00:00.000Z",
      },
    ]);

    await createDomain("example.com", "2028-02-29");

    expect(databaseQuery).toHaveBeenCalledOnce();
    expect(databaseQuery.mock.calls[0][1]).toEqual([
      "example.com",
      "2028-02-29",
      null,
    ]);
    expect(databaseQuery.mock.calls[0][0]).toContain("VALUES ($1, $2::date, $3::uuid)");
  });

  it("maps duplicate-name database errors to a safe conflict response", async () => {
    databaseQuery.mockRejectedValueOnce(Object.assign(new Error("private detail"), { code: "23505" }));

    await expect(createDomain("example.com", "2028-02-29")).rejects.toMatchObject({
      status: 409,
      code: "DOMAIN_EXISTS",
      message: "A domain with this name already exists.",
    });
  });

  it("preserves the existing client assignment when older clients omit clientId", async () => {
    databaseQuery.mockResolvedValueOnce([{
      id: "2a27b9a9-85f7-42a4-9c18-f32943c06d0c", domain_name: "example.com",
      expiration_date: "2028-02-29", created_at: "2026-10-27T12:00:00.000Z",
      updated_at: "2026-10-27T12:00:00.000Z", client_id: "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87",
    }]);
    await updateDomain("2a27b9a9-85f7-42a4-9c18-f32943c06d0c", "example.com", "2028-02-29");
    expect(databaseQuery.mock.calls[0][0]).not.toContain("client_id = $4::uuid");
    expect(databaseQuery.mock.calls[0][1]).toEqual(["2a27b9a9-85f7-42a4-9c18-f32943c06d0c", "example.com", "2028-02-29"]);
  });

  it("validates and applies an explicit client assignment", async () => {
    const clientId = "a5b3c933-ecf0-42a9-8217-0ec47a0d2a87";
    databaseQuery.mockResolvedValueOnce([{ id: clientId }]).mockResolvedValueOnce([{
      id: "2a27b9a9-85f7-42a4-9c18-f32943c06d0c", domain_name: "example.com",
      expiration_date: "2028-02-29", created_at: "2026-10-27T12:00:00.000Z",
      updated_at: "2026-10-27T12:00:00.000Z", client_id: clientId,
    }]);
    const result = await updateDomain("2a27b9a9-85f7-42a4-9c18-f32943c06d0c", "example.com", "2028-02-29", clientId);
    expect(databaseQuery.mock.calls[1][0]).toContain("client_id = $4::uuid");
    expect(result.item.clientId).toBe(clientId);
  });
});

describe("domain renewal operation", () => {
  beforeEach(() => {
    databaseQuery.mockReset();
  });

  it("updates the date and records history in one locked SQL operation", async () => {
    const domainId = "2a27b9a9-85f7-42a4-9c18-f32943c06d0c";
    databaseQuery.mockResolvedValueOnce([
      {
        id: domainId,
        domain_id: domainId,
        domain_name: "example.com",
        expiration_date: "2029-02-28",
        created_at: "2026-10-27T12:00:00.000Z",
        updated_at: "2026-10-27T12:00:00.000Z",
        renewal_id: "a3c81d35-3e6c-4b44-8b58-9a733b419e5f",
        previous_expiration_date: "2026-02-28",
        renewed_expiration_date: "2029-02-28",
        renewal_years: 3,
        renewed_at: "2026-10-27T12:00:00.000Z",
      },
    ]);

    const result = await renewDomain(domainId, 3);

    expect(databaseQuery).toHaveBeenCalledOnce();
    expect(databaseQuery.mock.calls[0][1]).toEqual([domainId, 3]);
    const statement = String(databaseQuery.mock.calls[0][0]);
    expect(statement).toContain("FOR UPDATE");
    expect(statement).toContain("UPDATE domains");
    expect(statement).toContain("INSERT INTO renewal_history");
    expect(statement).toContain("<= DATE '9999-12-31'");
    expect(result).toEqual({
      item: {
        id: domainId,
        domainName: "example.com",
        expirationDate: "2029-02-28",
        createdAt: "2026-10-27T12:00:00.000Z",
        updatedAt: "2026-10-27T12:00:00.000Z",
        clientId: null,
        clientName: null,
        credentialCount: 0,
        renewalHistoryCount: 0,
      },
      renewal: {
        id: "a3c81d35-3e6c-4b44-8b58-9a733b419e5f",
        domainId,
        previousExpirationDate: "2026-02-28",
        renewedExpirationDate: "2029-02-28",
        renewalYears: 3,
        renewedAt: "2026-10-27T12:00:00.000Z",
      },
    });
  });

  it("preserves linked credentials by unassigning the deleted domain and discloses history counts", async () => {
    const domainId = "2a27b9a9-85f7-42a4-9c18-f32943c06d0c";
    databaseTransaction.mockResolvedValueOnce([[{ id: domainId }], [], [], [{ snapshot_valid: 1 }], [{ id: domainId }]]);
    await permanentlyDeleteDomain(domainId, {
      deleteCredentials: false, expectedCredentialCount: 2, expectedRenewalHistoryCount: 3,
    });

    const statements = databaseQuery.mock.calls.map(([statement]) => String(statement));
    expect(databaseTransaction).toHaveBeenCalledOnce();
    expect(statements[1]).toContain("SELECT id FROM credentials WHERE domain_id = $1::uuid FOR UPDATE");
    expect(statements[2]).toContain("SELECT id FROM renewal_history WHERE domain_id = $1::uuid FOR UPDATE");
    expect(statements[3]).toContain("SELECT 1 / CASE WHEN");
    expect(statements[3]).toContain("credentials WHERE domain_id = $1::uuid");
    expect(statements[3]).toContain("renewal_history WHERE domain_id = $1::uuid");
    expect(statements[4]).toContain("DELETE FROM domains WHERE id = $1::uuid");
    expect(statements.some((statement) => statement.startsWith("DELETE FROM credentials"))).toBe(false);
    expect(statements.some((statement) => statement.startsWith("DELETE FROM renewal_history"))).toBe(false);
  });

  it("deletes linked credentials only when the deletion plan explicitly requests it", async () => {
    const domainId = "2a27b9a9-85f7-42a4-9c18-f32943c06d0c";
    databaseTransaction.mockResolvedValueOnce([[{ id: domainId }], [], [], [{ snapshot_valid: 1 }], [], [{ id: domainId }]]);
    await permanentlyDeleteDomain(domainId, {
      deleteCredentials: true, expectedCredentialCount: 2, expectedRenewalHistoryCount: 3,
    });

    const statements = databaseQuery.mock.calls.map(([statement]) => String(statement));
    expect(statements[4]).toContain("DELETE FROM credentials WHERE domain_id = $1::uuid");
    expect(statements[5]).toContain("DELETE FROM domains WHERE id = $1::uuid");
  });

  it("rejects a stale deletion count before changing a domain", async () => {
    const domainId = "2a27b9a9-85f7-42a4-9c18-f32943c06d0c";
    databaseTransaction.mockRejectedValueOnce(Object.assign(new Error("division by zero"), { code: "22012" }));
    databaseQuery.mockResolvedValue([{ id: domainId }]);

    await expect(permanentlyDeleteDomain(domainId, {
      deleteCredentials: false, expectedCredentialCount: 0, expectedRenewalHistoryCount: 0,
    })).rejects.toMatchObject({ status: 409, code: "DOMAIN_DEPENDENCIES_CHANGED" });
    expect(databaseTransaction).toHaveBeenCalledOnce();
    expect(databaseQuery.mock.calls.at(-1)?.[0]).toBe("SELECT id FROM domains WHERE id = $1::uuid");
  });

  it("returns not found if the domain row is absent", async () => {
    databaseQuery.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const result = renewDomain(
      "2a27b9a9-85f7-42a4-9c18-f32943c06d0c",
      1,
    );

    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({
      status: 404,
      code: "DOMAIN_NOT_FOUND",
    });
    expect(databaseQuery).toHaveBeenCalledTimes(2);
  });

  it("rejects a renewal beyond the supported date range without changing data", async () => {
    const domainId = "2a27b9a9-85f7-42a4-9c18-f32943c06d0c";
    databaseQuery
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: domainId }]);

    await expect(renewDomain(domainId, 1)).rejects.toMatchObject({
      status: 422,
      code: "RENEWAL_DATE_OUT_OF_RANGE",
    });
    expect(databaseQuery).toHaveBeenCalledTimes(2);
    expect(databaseQuery.mock.calls[0][0]).toContain("<= DATE '9999-12-31'");
    expect(databaseQuery.mock.calls[1][0]).toBe(
      "SELECT id FROM domains WHERE id = $1::uuid",
    );
  });
});
