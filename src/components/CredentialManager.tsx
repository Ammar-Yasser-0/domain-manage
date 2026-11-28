import { useCallback, useEffect, useRef, useState } from "react";
import {
  Archive, ArrowUpRight, Clipboard, Eye, EyeOff, KeyRound, Plus, RotateCcw,
  Search, ShieldCheck, SquarePen, Trash2,
} from "lucide-react";
import {
  createCredential, getCredentialSecretField, getCredentialSecretPresence, getCredentialSecrets, getCredentials,
  permanentlyDeleteCredential, setCredentialArchived, updateCredential,
} from "../lib/api";
import { formatDate } from "../lib/format";
import { createCredentialEditInput } from "../lib/credential-edit";
import { credentialCategories, type CredentialInput, type CredentialRecord, type CredentialSecretPresence, type CredentialSecrets, type CustomCredentialField } from "../types/credential";
import type { ClientRecord } from "../types/client";
import type { DomainRecord } from "../types/domain";
import { CredentialFormDialog } from "./CredentialFormDialog";
import { ActionMenu } from "./ActionMenu";
import { PermanentDeleteCredentialDialog } from "./PermanentDeleteCredentialDialog";

interface CredentialManagerProps {
  clients: ClientRecord[];
  domains: DomainRecord[];
  vaultUnlocked: boolean;
  vaultConfigured: boolean;
  initialClientId?: string;
  onRequestUnlock: () => void;
  onRecordsChanged: () => void;
}

interface RevealedCredential { secrets: CredentialSecrets; customFields: CustomCredentialField[] }
interface EditCredential { item: CredentialRecord; input: CredentialInput; presence: CredentialSecretPresence }
type SecretField = Exclude<keyof CredentialSecrets, "confidentialCustomFields">;

export function CredentialManager({ clients, domains, vaultUnlocked, vaultConfigured, initialClientId, onRequestUnlock, onRecordsChanged }: CredentialManagerProps) {
  const [items, setItems] = useState<CredentialRecord[]>([]);
  const [search, setSearch] = useState("");
  const [clientId, setClientId] = useState(initialClientId ?? "");
  const [category, setCategory] = useState("");
  const [domainId, setDomainId] = useState("");
  const [archived, setArchived] = useState<"active" | "archived">("active");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revealed, setRevealed] = useState<Record<string, RevealedCredential>>({});
  const [editing, setEditing] = useState<EditCredential | null>(null);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<CredentialRecord | null>(null);
  const timeoutIds = useRef(new Map<string, number>());

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await getCredentials({ search, clientId, category, domainId, archived });
      setItems(response.items);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Credentials could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [search, clientId, category, domainId, archived]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 180);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  const clearRevealed = useCallback((id?: string) => {
    if (id) {
      const timeout = timeoutIds.current.get(id);
      if (timeout) window.clearTimeout(timeout);
      timeoutIds.current.delete(id);
      setRevealed((current) => { const next = { ...current }; delete next[id]; return next; });
    } else {
      for (const timeout of timeoutIds.current.values()) window.clearTimeout(timeout);
      timeoutIds.current.clear();
      setRevealed({});
    }
  }, []);

  useEffect(() => {
    const timeouts = timeoutIds.current;
    function lockSecrets() {
      clearRevealed();
      setEditing(null);
      setAdding(false);
    }
    window.addEventListener("domainflow:vault-locked", lockSecrets);
    return () => {
      window.removeEventListener("domainflow:vault-locked", lockSecrets);
      for (const timeout of timeouts.values()) window.clearTimeout(timeout);
      timeouts.clear();
    };
  }, [clearRevealed]);

  useEffect(() => {
    if (!vaultUnlocked) {
      clearRevealed();
      setEditing(null);
      setAdding(false);
    }
  }, [vaultUnlocked, clearRevealed]);

  function requireUnlocked(): boolean {
    if (vaultUnlocked) return true;
    setNotice("Unlock the vault before viewing or changing confidential credentials.");
    onRequestUnlock();
    return false;
  }

  async function reveal(item: CredentialRecord) {
    if (!requireUnlocked()) return;
    setNotice("");
    try {
      const response = await getCredentialSecrets(item.id);
      const customFields = [
        ...item.publicCustomFields.map((field) => ({ ...field, confidential: false })),
        ...response.secrets.confidentialCustomFields.map((field) => ({ ...field, confidential: true })),
      ];
      clearRevealed(item.id);
      setRevealed((current) => ({ ...current, [item.id]: { secrets: response.secrets, customFields } }));
      timeoutIds.current.set(item.id, window.setTimeout(() => clearRevealed(item.id), 30_000));
    } catch (caught) {
      const maybeApi = caught as { status?: number };
      if (maybeApi.status === 423) {
        clearRevealed();
        window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      }
      setNotice(caught instanceof Error ? caught.message : "This credential could not be revealed.");
    }
  }

  async function copy(item: CredentialRecord, field: SecretField) {
    if (!requireUnlocked()) return;
    setNotice("");
    try {
      const response = await getCredentialSecretField(item.id, field);
      if (!response.value) {
        setNotice("This credential has no saved value for that field.");
        return;
      }
      await navigator.clipboard.writeText(response.value);
      setNotice(field === "username" ? "Username copied." : "Confidential value copied. Clear your clipboard when finished.");
    } catch (caught) {
      const maybeApi = caught as { status?: number };
      if (maybeApi.status === 423) {
        clearRevealed();
        window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      }
      setNotice(caught instanceof Error ? caught.message : "The value could not be copied.");
    }
  }

  async function startEdit(item: CredentialRecord) {
    if (!requireUnlocked()) return;
    setNotice("");
    try {
      const response = await getCredentialSecretPresence(item.id);
      const input = createCredentialEditInput(item, response.presence);
      setEditing({ item, input, presence: response.presence });
    } catch (caught) {
      const maybeApi = caught as { status?: number };
      if (maybeApi.status === 423) window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      setNotice(caught instanceof Error ? caught.message : "This credential could not be opened for editing.");
    }
  }

  async function save(input: CredentialInput) {
    try {
      if (editing) await updateCredential(editing.item.id, input);
      else await createCredential(input);
      setEditing(null);
      setAdding(false);
      setRevealed({});
      await refresh();
      onRecordsChanged();
      setNotice(editing ? "Credential updated." : "Credential saved.");
    } catch (caught) {
      if ((caught as { status?: number }).status === 423) window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      throw caught;
    }
  }

  async function archive(item: CredentialRecord) {
    if (!requireUnlocked()) return;
    try {
      await setCredentialArchived(item.id, !item.archivedAt);
      clearRevealed(item.id);
      await refresh();
      onRecordsChanged();
      setNotice(item.archivedAt ? "Credential restored." : "Credential archived.");
    } catch (caught) {
      if ((caught as { status?: number }).status === 423) window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      setNotice(caught instanceof Error ? caught.message : "The credential could not be updated.");
    }
  }

  function beginPermanentDelete(item: CredentialRecord) {
    if (!requireUnlocked()) return;
    setDeleting(item);
  }

  async function confirmPermanentDelete() {
    if (!deleting) return;
    const item = deleting;
    try {
      await permanentlyDeleteCredential(item.id);
      clearRevealed(item.id);
      setDeleting(null);
      await refresh();
      onRecordsChanged();
      setNotice("Credential permanently deleted.");
    } catch (caught) {
      if ((caught as { status?: number }).status === 423) window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      throw caught;
    }
  }

  const activeDomains = domains.filter((domain) => !clientId || domain.clientId === clientId);
  const activeClients = clients.filter((client) => !client.archivedAt);
  return (
    <section>
      <div className="page-heading"><div className="page-heading-copy"><p className="eyebrow">Private workspace</p><h1 id="page-title">Credentials</h1><p className="page-description">Encrypted account details, organized by client and domain.</p></div><button className="button button--primary add-domain-button" onClick={() => { if (requireUnlocked()) setAdding(true); }} type="button"><Plus size={19} />Add credential</button></div>
      <div className="vault-state-banner"><span className={"vault-state-dot " + (vaultUnlocked ? "is-unlocked" : "")} /><div><strong>{vaultUnlocked ? "Vault unlocked" : vaultConfigured ? "Vault locked" : "Vault not configured"}</strong><span>{vaultUnlocked ? "Confidential fields remain masked until you reveal one record." : vaultConfigured ? "Unlock the vault to add, edit, or reveal credentials." : "Set the vault environment values and run the additive database migration before using this module."}</span></div>{vaultConfigured && !vaultUnlocked && <button className="button button--secondary button--small" onClick={onRequestUnlock} type="button"><ShieldCheck size={15} />Unlock vault</button>}</div>
      <section className="surface-card credential-list-card">
        <div className="list-toolbar credential-toolbar"><label className="search-field"><Search size={17} aria-hidden="true" /><input aria-label="Search credentials" placeholder="Search credential, provider, client, or domain" value={search} onChange={(event) => setSearch(event.target.value)} /></label><label className="compact-select"><span className="sr-only">Client</span><select value={clientId} onChange={(event) => { setClientId(event.target.value); setDomainId(""); }}><option value="">All clients</option>{activeClients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label><label className="compact-select"><span className="sr-only">Credential category</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>{credentialCategories.map((item) => <option key={item} value={item}>{item.replaceAll("-", " ")}</option>)}</select></label><label className="compact-select"><span className="sr-only">Domain</span><select value={domainId} onChange={(event) => setDomainId(event.target.value)}><option value="">All domains</option>{activeDomains.map((domain) => <option key={domain.id} value={domain.id}>{domain.domainName}</option>)}</select></label><div className="filter-tabs compact-filter-tabs" role="group" aria-label="Archived credentials"><button className={archived === "active" ? "filter-tab is-selected" : "filter-tab"} onClick={() => setArchived("active")} type="button">Current</button><button className={archived === "archived" ? "filter-tab is-selected" : "filter-tab"} onClick={() => setArchived("archived")} type="button">Archived</button></div></div>
        {error && <p className="inline-error" role="alert">{error}</p>}{notice && <p className="inline-notice" role="status">{notice}</p>}
        {loading ? <div className="empty-panel">Loading credentials…</div> : items.length === 0 ? <div className="empty-panel"><span className="empty-panel-icon"><KeyRound size={24} /></span><h2>{search ? "No matching credentials" : "No credentials saved"}</h2><p>{search ? "Try a different search or filter." : "Add an encrypted credential for a client or domain."}</p></div> : <div className="credential-list">{items.map((item) => {
          const shown = revealed[item.id];
          const isClientArchived = clients.some((client) => client.id === item.clientId && Boolean(client.archivedAt));
          return <article className={"credential-card " + (item.archivedAt ? "credential-card--archived" : "")} key={item.id}>
            <div className="credential-card-main"><span className="list-icon list-icon--teal"><KeyRound size={18} aria-hidden="true" /></span><div className="credential-card-title"><div><h2>{item.name}</h2>{item.archivedAt && <span className="status-pill status-pill--muted">Archived</span>}</div><p>{item.clientName}{item.domainName ? " · " + item.domainName : " · Client-level"} · {item.category.replaceAll("-", " ")}</p>{item.provider && <small>{item.provider}</small>}</div><div className="credential-card-updated"><span>Updated</span><strong>{formatDate(item.updatedAt.slice(0, 10))}</strong></div></div>
            <div className="credential-card-toolbar">{item.loginUrl && <a className="text-button" href={item.loginUrl} rel="noopener noreferrer" target="_blank">Open login <ArrowUpRight size={14} /></a>}<button className="text-button" onClick={() => shown ? clearRevealed(item.id) : void reveal(item)} type="button">{shown ? <EyeOff size={15} /> : <Eye size={15} />}{shown ? "Hide values" : "Reveal values"}</button><button className="text-button" disabled={!vaultUnlocked || Boolean(item.archivedAt)} onClick={() => void copy(item, "username")} type="button"><Clipboard size={15} />Copy username</button><button className="text-button" disabled={!vaultUnlocked || Boolean(item.archivedAt)} onClick={() => void copy(item, "password")} type="button"><Clipboard size={15} />Copy password</button><ActionMenu label={item.name} items={[{ label: "Edit", icon: SquarePen, disabled: isClientArchived, onSelect: () => void startEdit(item) }, { label: item.archivedAt ? "Restore" : "Archive", icon: item.archivedAt ? RotateCcw : Archive, disabled: !vaultUnlocked, onSelect: () => void archive(item) }, { label: "Delete permanently", icon: Trash2, tone: "danger", onSelect: () => beginPermanentDelete(item) }]} /></div>
            {shown && <div className="revealed-values" aria-label={item.name + " revealed confidential values"}><div className="revealed-values-heading"><span><ShieldCheck size={15} />Confidential data</span><span>Auto-hides in 30 seconds</span></div><div className="revealed-values-grid">{(["username", "password", "apiKey", "accessToken", "clientIdValue", "clientSecret"] as const).filter((key) => shown.secrets[key]).map((key) => <div className="revealed-value" key={key}><span>{key === "clientIdValue" ? "Client ID" : key === "apiKey" ? "API key" : key === "accessToken" ? "Access token" : key === "clientSecret" ? "Client secret" : key[0].toUpperCase() + key.slice(1)}</span><code>{shown.secrets[key]}</code><button aria-label={"Copy " + key} className="icon-button" onClick={() => void copy(item, key)} type="button"><Clipboard size={14} /></button></div>)}{shown.secrets.confidentialNotes && <div className="revealed-note"><span>Confidential notes</span><p>{shown.secrets.confidentialNotes}</p></div>}{shown.customFields.filter((field) => field.confidential).map((field) => <div className="revealed-value" key={field.name}><span>{field.name}</span><code>{field.value}</code></div>)}</div></div>}
          </article>;
        })}</div>}
      </section>
      <footer className="page-footer"><span className="footer-lock"><ShieldCheck size={15} aria-hidden="true" />Encrypted at rest</span><span>{items.length} {items.length === 1 ? "credential" : "credentials"} shown · secret values are excluded from search and exports</span></footer>
      {(adding || editing) && <CredentialFormDialog clients={clients} domains={domains} credential={editing?.item} initialSecrets={editing?.input} secretPresence={editing?.presence} onClose={() => { setAdding(false); setEditing(null); }} onSubmit={save} />}
      {deleting && vaultUnlocked && <PermanentDeleteCredentialDialog credential={deleting} onClose={() => setDeleting(null)} onConfirm={confirmPermanentDelete} />}
    </section>
  );
}
