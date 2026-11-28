import { useCallback, useEffect, useState } from "react";
import {
  Archive, ArrowLeft, ArrowUpRight, Building2, FileText, Globe2, KeyRound, LockKeyhole,
  Plus, RotateCcw, Search, ShieldCheck, SquarePen, Trash2,
} from "lucide-react";
import {
  createClient, getClient, getClientPrivateNotes, getClients, getCredentials,
  getDomains, permanentlyDeleteClient as deleteClientPermanently, setClientArchived, updateClient, updateClientPrivateNotes,
} from "../lib/api";
import type { ClientDeletionPlan, ClientInput, ClientRecord } from "../types/client";
import type { CredentialRecord } from "../types/credential";
import type { DomainRecord } from "../types/domain";
import { formatDate } from "../lib/format";
import { ClientFormDialog } from "./ClientFormDialog";
import { ActionMenu } from "./ActionMenu";
import { PermanentDeleteClientDialog } from "./PermanentDeleteClientDialog";

type ClientTab = "overview" | "domains" | "credentials" | "notes";

interface ClientManagerProps {
  vaultUnlocked: boolean;
  onRequestUnlock: () => void;
  onOpenCredentials: (clientId?: string) => void;
  onClientsChanged: () => void;
}

export function ClientManager({ vaultUnlocked, onRequestUnlock, onOpenCredentials, onClientsChanged }: ClientManagerProps) {
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [selectedClientId, setSelectedClientId] = useState("");
  const [profile, setProfile] = useState<ClientRecord | null>(null);
  const [domains, setDomains] = useState<DomainRecord[]>([]);
  const [credentials, setCredentials] = useState<CredentialRecord[]>([]);
  const [tab, setTab] = useState<ClientTab>("overview");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "inactive">("all");
  const [archived, setArchived] = useState<"active" | "archived">("active");
  const [dialogClient, setDialogClient] = useState<ClientRecord | null | undefined>(undefined);
  const [deleteClient, setDeleteClient] = useState<ClientRecord | null>(null);
  const [replacementClients, setReplacementClients] = useState<ClientRecord[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [privateNotes, setPrivateNotes] = useState("");
  const [privateNotesLoaded, setPrivateNotesLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const refreshClients = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await getClients({ search, status, archived });
      setClients(response.items);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Clients could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [search, status, archived]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refreshClients(), 180);
    return () => window.clearTimeout(timer);
  }, [refreshClients]);

  useEffect(() => {
    if (!selectedClientId) return;
    window.scrollTo(0, 0);
    let active = true;
    setLoading(true);
    setError("");
    setPrivateNotes("");
    setPrivateNotesLoaded(false);
    Promise.all([getClient(selectedClientId), getDomains(selectedClientId), getCredentials({ clientId: selectedClientId })])
      .then(([clientResult, domainResult, credentialResult]) => {
        if (!active) return;
        setProfile(clientResult.item);
        setDomains(domainResult.items);
        setCredentials(credentialResult.items);
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : "The client profile could not be loaded.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selectedClientId]);

  useEffect(() => {
    function clearPrivateNotes() {
      setPrivateNotes("");
      setPrivateNotesLoaded(false);
    }
    window.addEventListener("domainflow:vault-locked", clearPrivateNotes);
    return () => window.removeEventListener("domainflow:vault-locked", clearPrivateNotes);
  }, []);

  async function saveClient(input: ClientInput) {
    if (dialogClient) await updateClient(dialogClient.id, input);
    else await createClient(input);
    setDialogClient(undefined);
    onClientsChanged();
    await refreshClients();
    if (selectedClientId) {
      const response = await getClient(selectedClientId);
      setProfile(response.item);
    }
  }

  async function toggleArchive(client: ClientRecord) {
    try {
      await setClientArchived(client.id, !client.archivedAt);
      onClientsChanged();
      await refreshClients();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The client could not be updated.");
    }
  }

  async function beginPermanentDelete(client: ClientRecord) {
    setError("");
    setDeleteClient(client);
    setReplacementClients([]);
    if (!vaultUnlocked) onRequestUnlock();
    if (client.credentialCount + client.archivedCredentialCount > 0) {
      try {
        const response = await getClients({ status: "active", archived: "active" });
        setReplacementClients(response.items.filter((candidate) => candidate.id !== client.id && candidate.status === "active"));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Active clients could not be loaded.");
      }
    }
  }

  async function confirmPermanentDelete(plan: ClientDeletionPlan) {
    if (!deleteClient) return;
    const target = deleteClient;
    await deleteClientPermanently(target.id, plan);
    setDeleteClient(null);
    setPrivateNotes("");
    setPrivateNotesLoaded(false);
    if (selectedClientId === target.id) {
      setSelectedClientId("");
      setProfile(null);
      setDomains([]);
      setCredentials([]);
    }
    onClientsChanged();
    await refreshClients();
  }

  async function openPrivateNotes() {
    if (!vaultUnlocked) {
      onRequestUnlock();
      setNotice("Unlock the vault to view confidential client notes.");
      return;
    }
    if (!profile) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await getClientPrivateNotes(profile.id);
      setPrivateNotes(response.notes);
      setPrivateNotesLoaded(true);
    } catch (caught) {
      if ((caught as { status?: number }).status === 423) window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      setNotice(caught instanceof Error ? caught.message : "Confidential notes could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function savePrivateNotes() {
    if (!profile || !vaultUnlocked) return;
    setBusy(true);
    setNotice("");
    try {
      await updateClientPrivateNotes(profile.id, privateNotes);
      setNotice("Confidential notes saved in the vault.");
    } catch (caught) {
      if ((caught as { status?: number }).status === 423) window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      setNotice(caught instanceof Error ? caught.message : "Confidential notes could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (selectedClientId && profile) {
    return (
      <section className="client-profile">
        <button className="text-button back-link" onClick={() => { setSelectedClientId(""); setProfile(null); }} type="button"><ArrowLeft size={17} aria-hidden="true" />Back to clients</button>
        <div className="page-heading profile-heading">
          <div className="page-heading-copy"><p className="eyebrow">Client profile</p><h1 id="page-title">{profile.name}</h1><p className="page-description">{profile.contactPerson || "Client details and associated assets."}</p></div>
          <div className="profile-heading-actions"><span className={"status-pill " + (profile.status === "active" ? "status-pill--active" : "status-pill--muted")}>{profile.status}</span><ActionMenu label={profile.name} items={[{ label: "Edit client", icon: SquarePen, onSelect: () => setDialogClient(profile) }, { label: profile.archivedAt ? "Restore client" : "Archive client", icon: profile.archivedAt ? RotateCcw : Archive, onSelect: () => void toggleArchive(profile) }, { label: "Delete permanently", icon: Trash2, tone: "danger", onSelect: () => void beginPermanentDelete(profile) }]} /></div>
        </div>
        <div className="profile-tabs" role="tablist" aria-label="Client profile sections">
          {(["overview", "domains", "credentials", "notes"] as const).map((item) => <button aria-selected={tab === item} className={"profile-tab " + (tab === item ? "is-selected" : "")} key={item} onClick={() => setTab(item)} role="tab" type="button">{item === "overview" ? "Overview" : item === "domains" ? "Domains" : item === "credentials" ? "Credentials" : "Notes"}</button>)}
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {loading ? <div className="empty-panel">Loading client profile…</div> : (
          <div className="profile-panel">
            {tab === "overview" && <div className="profile-overview-grid">
              <article className="surface-card profile-info-card"><div className="surface-card-heading"><Building2 size={20} /><h2>Client information</h2></div><dl className="detail-list"><div><dt>Contact</dt><dd>{profile.contactPerson || "Not provided"}</dd></div><div><dt>Email</dt><dd>{profile.email || "Not provided"}</dd></div><div><dt>Phone</dt><dd>{profile.phone || "Not provided"}</dd></div><div><dt>Website</dt><dd>{profile.website ? <a href={profile.website} rel="noreferrer noopener" target="_blank">{profile.website}<ArrowUpRight size={13} /></a> : "Not provided"}</dd></div><div><dt>Created</dt><dd>{formatDate(profile.createdAt.slice(0, 10))}</dd></div><div><dt>Updated</dt><dd>{formatDate(profile.updatedAt.slice(0, 10))}</dd></div></dl></article>
              <div className="profile-stats"><button className="surface-card profile-count-card" onClick={() => setTab("domains")} type="button"><Globe2 size={20} /><span><strong>{profile.domainCount}</strong><small>Domains</small></span></button><button className="surface-card profile-count-card" onClick={() => setTab("credentials")} type="button"><KeyRound size={20} /><span><strong>{profile.credentialCount}</strong><small>Credentials</small></span></button><article className="surface-card general-note-preview"><div className="surface-card-heading"><FileText size={19} /><h2>General notes</h2></div><p>{profile.notes || "No general notes have been added."}</p></article></div>
            </div>}
            {tab === "domains" && <div className="surface-card"><div className="section-card-heading"><div><h2>Domains</h2><p>Existing domain records linked to this client.</p></div><button className="button button--secondary button--small" onClick={() => { window.dispatchEvent(new CustomEvent("domainflow:show-domains")); }} type="button"><Globe2 size={15} />Open domains</button></div>{domains.length ? <div className="compact-list">{domains.map((domain) => <div className="compact-list-row" key={domain.id}><span className="list-icon list-icon--blue"><Globe2 size={17} /></span><div><strong>{domain.domainName}</strong><small>Expires {formatDate(domain.expirationDate)}</small></div><span className="status-pill status-pill--muted">Tracked</span></div>)}</div> : <div className="empty-inline">No domains are assigned to this client.</div>}</div>}
            {tab === "credentials" && <div className="surface-card"><div className="section-card-heading"><div><h2>Credentials</h2><p>Only non-confidential details appear here.</p></div><button className="button button--secondary button--small" onClick={() => onOpenCredentials(profile.id)} type="button"><KeyRound size={15} />Manage credentials</button></div>{credentials.length ? <div className="compact-list">{credentials.map((credential) => <div className="compact-list-row" key={credential.id}><span className="list-icon list-icon--teal"><KeyRound size={17} /></span><div><strong>{credential.name}</strong><small>{credential.category.replaceAll("-", " ")}{credential.domainName ? " · " + credential.domainName : " · Client-level"}</small></div><span className="text-muted">Updated {formatDate(credential.updatedAt.slice(0, 10))}</span></div>)}</div> : <div className="empty-inline">No credentials have been added.</div>}</div>}
            {tab === "notes" && <div className="notes-grid"><article className="surface-card"><div className="surface-card-heading"><FileText size={19} /><h2>General notes</h2></div><p className="notes-description">Visible to anyone with access to this workspace.</p><p className="general-notes-content">{profile.notes || "No general notes have been added."}</p><button className="button button--secondary button--small" onClick={() => setDialogClient(profile)} type="button">Edit general notes</button></article><article className="surface-card confidential-note-card"><div className="surface-card-heading"><LockKeyhole size={19} /><h2>Confidential notes</h2><span className="secure-label">Encrypted</span></div><p className="notes-description">Encrypted in the database. Unlock the vault to view or edit.</p>{privateNotesLoaded ? <textarea aria-label="Confidential client notes" className="notes-editor" maxLength={20_000} rows={8} value={privateNotes} onChange={(event) => setPrivateNotes(event.target.value)} /> : <div className="locked-note-box"><ShieldCheck size={20} /><span>{vaultUnlocked ? "Load confidential notes when you need them." : "Vault is locked."}</span></div>}{notice && <p className="inline-notice" role="status">{notice}</p>}<div className="notes-actions"><button className="button button--secondary button--small" disabled={busy} onClick={() => void openPrivateNotes()} type="button">{privateNotesLoaded ? "Reload notes" : "Unlock and view"}</button>{privateNotesLoaded && <button className="button button--primary button--small" disabled={busy || !vaultUnlocked} onClick={() => void savePrivateNotes()} type="button">{busy ? "Saving…" : "Save encrypted notes"}</button>}</div></article></div>}
          </div>
        )}
        <footer className="page-footer"><span className="footer-lock"><ShieldCheck size={15} aria-hidden="true" />Private by design</span><span>Confidential notes require an unlocked vault.</span></footer>
        {dialogClient !== undefined && <ClientFormDialog client={dialogClient ?? undefined} onClose={() => setDialogClient(undefined)} onSubmit={saveClient} />}
        {deleteClient && vaultUnlocked && <PermanentDeleteClientDialog client={deleteClient} replacementClients={replacementClients} onClose={() => setDeleteClient(null)} onConfirm={confirmPermanentDelete} />}
      </section>
    );
  }

  return (
    <section>
      <section aria-labelledby="page-title" className="page-heading">
        <div className="page-heading-copy"><p className="eyebrow">Workspace</p><h1 id="page-title">Clients</h1><p className="page-description">Organize contacts, domains, and account access.</p></div>
        <button className="button button--primary add-domain-button" onClick={() => setDialogClient(null)} type="button"><Plus size={19} />Add client</button>
      </section>
      <section className="surface-card client-list-card">
        <div className="list-toolbar">
          <label className="search-field"><Search size={17} aria-hidden="true" /><input aria-label="Search clients" placeholder="Search by client, contact, or email" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label className="compact-select"><span className="sr-only">Client status</span><select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          <div className="filter-tabs compact-filter-tabs" role="group" aria-label="Archived clients"><button className={archived === "active" ? "filter-tab is-selected" : "filter-tab"} onClick={() => setArchived("active")} type="button">Current</button><button className={archived === "archived" ? "filter-tab is-selected" : "filter-tab"} onClick={() => setArchived("archived")} type="button">Archived</button></div>
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {loading ? <div className="empty-panel">Loading clients…</div> : clients.length ? <div className="client-grid">{clients.map((client) => <article className={"client-card surface-card " + (client.archivedAt ? "client-card--archived" : "")} key={client.id}>
          <div className="client-card-top"><span className="client-avatar"><Building2 size={19} aria-hidden="true" /></span><span className={"status-pill " + (client.status === "active" ? "status-pill--active" : "status-pill--muted")}>{client.status}</span></div>
          <button className="client-name-button" onClick={() => { setSelectedClientId(client.id); setTab("overview"); }} type="button">{client.name}<ArrowUpRight size={15} /></button>
          <p className="client-contact">{client.contactPerson || "No contact person"}{client.email ? " · " + client.email : ""}</p>
          <div className="client-assets"><span><Globe2 size={15} />{client.domainCount} domains</span><span><KeyRound size={15} />{client.credentialCount} credentials</span></div>
          <div className="client-card-actions"><button className="text-button" onClick={() => { setSelectedClientId(client.id); setTab("overview"); }} type="button">View profile</button><ActionMenu label={client.name} items={[{ label: "Edit client", icon: SquarePen, onSelect: () => setDialogClient(client) }, { label: client.archivedAt ? "Restore client" : "Archive client", icon: client.archivedAt ? RotateCcw : Archive, onSelect: () => void toggleArchive(client) }, { label: "Delete permanently", icon: Trash2, tone: "danger", onSelect: () => void beginPermanentDelete(client) }]} /></div>
        </article>)}</div> : <div className="empty-panel"><span className="empty-panel-icon"><Building2 size={24} /></span><h2>{search ? "No matching clients" : archived === "archived" ? "No archived clients" : "No clients yet"}</h2><p>{search ? "Try a different name or email." : "Add a client to connect domain records and credentials."}</p>{archived === "active" && <button className="button button--primary button--small" onClick={() => setDialogClient(null)} type="button"><Plus size={16} />Add client</button>}</div>}
      </section>
      <footer className="page-footer"><span className="footer-lock"><ShieldCheck size={15} aria-hidden="true" />Private by design</span><span>{clients.length} {clients.length === 1 ? "client" : "clients"} shown</span></footer>
      {dialogClient !== undefined && <ClientFormDialog client={dialogClient ?? undefined} onClose={() => setDialogClient(undefined)} onSubmit={saveClient} />}
      {deleteClient && vaultUnlocked && <PermanentDeleteClientDialog client={deleteClient} replacementClients={replacementClients} onClose={() => setDeleteClient(null)} onConfirm={confirmPermanentDelete} />}
    </section>
  );
}
