import { useMemo, useState, type FormEvent } from "react";
import { KeyRound, Plus, ShieldCheck, X } from "lucide-react";
import {
  credentialCategories,
  credentialSecretFields,
  type CredentialCategory,
  type CredentialInput,
  type CredentialRecord,
  type CredentialSecretField,
  type CredentialSecretPresence,
  type CustomCredentialField,
} from "../types/credential";
import type { ClientRecord } from "../types/client";
import type { DomainRecord } from "../types/domain";
import { Modal } from "./Modal";

interface CredentialFormDialogProps {
  clients: ClientRecord[];
  domains: DomainRecord[];
  credential?: CredentialRecord;
  initialSecrets?: CredentialInput;
  secretPresence?: CredentialSecretPresence;
  onClose: () => void;
  onSubmit: (input: CredentialInput) => Promise<void>;
}

interface CustomFieldDraft extends CustomCredentialField {
  saved: boolean;
  clearSaved: boolean;
}

const categoryLabels: Record<CredentialCategory, string> = {
  "website-cms": "Website and CMS", hosting: "Hosting", "domain-registrar": "Domain registrar",
  "dns-cloudflare": "DNS and Cloudflare", "api-access": "API keys and access tokens", database: "Database",
  "email-smtp": "Email and SMTP", "vps-ssh": "VPS and SSH", "ftp-sftp": "FTP and SFTP",
  "cloud-services": "Cloud services", "payment-gateways": "Payment gateways",
  "crm-third-party": "CRM and third-party", custom: "Custom",
};

const privateFieldLabels: Record<keyof Pick<CredentialInput, "username" | "password" | "apiKey" | "accessToken" | "clientIdValue" | "clientSecret">, string> = {
  username: "Username or email", password: "Password", apiKey: "API key", accessToken: "Access token",
  clientIdValue: "Client ID", clientSecret: "Client secret",
};

const accountFields: Array<keyof typeof privateFieldLabels> = ["username", "password"];
const apiFields: Array<keyof typeof privateFieldLabels> = ["apiKey", "accessToken", "clientIdValue", "clientSecret"];

function fieldsForCategory(category: CredentialCategory): Array<keyof typeof privateFieldLabels> {
  switch (category) {
    case "api-access": case "cloud-services": case "payment-gateways": case "crm-third-party":
      return apiFields;
    case "dns-cloudflare": return ["username", "password", "apiKey", "accessToken"];
    case "custom": return [...accountFields, ...apiFields];
    default: return accountFields;
  }
}

const emptyInput = (clientId: string): CredentialInput => ({
  clientId, domainId: null, name: "", category: "website-cms", provider: "", loginUrl: "", expirationDate: null,
  username: "", password: "", apiKey: "", accessToken: "", clientIdValue: "", clientSecret: "",
  confidentialNotes: "", customFields: [], clearConfidentialFields: [], clearCustomFields: [],
});

export function CredentialFormDialog({ clients, domains, credential, initialSecrets, secretPresence, onClose, onSubmit }: CredentialFormDialogProps) {
  const firstClient = clients.find((client) => !client.archivedAt)?.id ?? "";
  const [form, setForm] = useState<CredentialInput>(() => credential && initialSecrets
    ? { ...initialSecrets, clientId: credential.clientId, domainId: credential.domainId, name: credential.name,
      category: credential.category, provider: credential.provider, loginUrl: credential.loginUrl,
      expirationDate: credential.expirationDate }
    : emptyInput(firstClient));
  const [customFields, setCustomFields] = useState<CustomFieldDraft[]>(() => form.customFields.map((field) => ({
    ...field,
    saved: field.confidential && Boolean(secretPresence?.confidentialCustomFieldNames.includes(field.name)),
    clearSaved: false,
  })));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const availableDomains = useMemo(() => domains.filter((domain) => domain.clientId === form.clientId), [domains, form.clientId]);

  function update<K extends keyof CredentialInput>(field: K, value: CredentialInput[K]) {
    const secretField = credentialSecretFields.includes(field as CredentialSecretField) ? field as CredentialSecretField : null;
    setForm((current) => ({
      ...current,
      [field]: value,
      ...(secretField && credential ? {
        clearConfidentialFields: (current.clearConfidentialFields ?? []).filter((cleared) => cleared !== secretField),
      } : {}),
    }));
    setError("");
  }

  function clearSavedField(field: CredentialSecretField, clear: boolean) {
    setForm((current) => ({
      ...current,
      [field]: clear ? "" : current[field],
      clearConfidentialFields: clear
        ? [...new Set([...(current.clearConfidentialFields ?? []), field])]
        : (current.clearConfidentialFields ?? []).filter((value) => value !== field),
    }));
  }

  function updateCustom(index: number, change: Partial<CustomFieldDraft>) {
    setCustomFields((current) => current.map((field, fieldIndex) => {
      if (fieldIndex !== index) return field;
      return { ...field, ...change, ...(change.value ? { clearSaved: false } : {}) };
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!form.clientId || !form.name.trim()) {
      setError("Choose a client and enter a credential name.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        ...form,
        name: form.name.trim(),
        customFields: customFields.map(({ name, value, confidential }) => ({ name, value, confidential })),
        clearCustomFields: customFields.filter((field) => field.saved && field.clearSaved).map((field) => field.name),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The credential could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const visibleFields = fieldsForCategory(form.category);
  return (
    <Modal open onClose={onClose} placement="wide" titleId="credential-form-title">
      <div className="modal-card credential-form-card">
        <div className="modal-heading"><span className="modal-heading-icon modal-heading-icon--teal"><KeyRound size={22} aria-hidden="true" /></span><div><h2 id="credential-form-title">{credential ? "Edit credential" : "Add credential"}</h2><p>{credential ? "Saved confidential values stay in the vault unless you replace or clear them." : "Confidential fields are encrypted before they reach the database."}</p></div><button aria-label="Close dialog" className="icon-button modal-close" onClick={onClose} type="button"><X size={19} aria-hidden="true" /></button></div>
        <form className="dialog-form credential-form-grid" onSubmit={(event) => void handleSubmit(event)}>
          <label className="field"><span>Credential name</span><input autoFocus maxLength={160} required value={form.name} onChange={(event) => update("name", event.target.value)} placeholder="Main website admin" /></label>
          <label className="field"><span>Category</span><select value={form.category} onChange={(event) => update("category", event.target.value as CredentialCategory)}>{credentialCategories.map((category) => <option key={category} value={category}>{categoryLabels[category]}</option>)}</select></label>
          <label className="field"><span>Client</span><select required value={form.clientId} onChange={(event) => { update("clientId", event.target.value); update("domainId", null); }}><option value="">Choose client</option>{clients.filter((client) => !client.archivedAt || client.id === credential?.clientId).map((client) => <option key={client.id} value={client.id}>{client.name}{client.archivedAt ? " (archived — restore to edit)" : ""}</option>)}</select></label>
          <label className="field"><span>Domain <small>(optional)</small></span><select disabled={!form.clientId} value={form.domainId ?? ""} onChange={(event) => update("domainId", event.target.value || null)}><option value="">Client-level credential</option>{availableDomains.map((domain) => <option key={domain.id} value={domain.id}>{domain.domainName}</option>)}</select></label>
          <label className="field"><span>Service provider</span><input maxLength={160} value={form.provider} onChange={(event) => update("provider", event.target.value)} placeholder="Cloudflare" /></label>
          <label className="field"><span>Login or service URL</span><input autoComplete="url" maxLength={2048} placeholder="https://..." type="url" value={form.loginUrl} onChange={(event) => update("loginUrl", event.target.value)} /></label>
          <label className="field"><span>Expiration date <small>(optional)</small></span><input type="date" value={form.expirationDate ?? ""} onChange={(event) => update("expirationDate", event.target.value || null)} /></label>
          <div className="credential-sensitive-fields credential-form-wide"><div className="field-section-heading"><div><h3>Confidential fields</h3><p>{credential ? "Saved values stay hidden. Leave a replacement blank to keep it." : "Only stored encrypted and shown after a vault unlock."}</p></div><ShieldCheck size={19} aria-hidden="true" /></div><div className="credential-secret-grid">
            {visibleFields.map((field) => {
              const hasSavedValue = Boolean(secretPresence?.[field]);
              return <div className="credential-secret-field" key={field}><label className="field"><span>{privateFieldLabels[field]}{hasSavedValue && <small className="saved-secret-status">Saved</small>}</span><input autoComplete="off" maxLength={16_384} placeholder={hasSavedValue ? "Leave blank to keep saved value" : ""} type={field === "password" || field === "clientSecret" || field === "apiKey" || field === "accessToken" ? "password" : "text"} value={form[field]} onChange={(event) => update(field, event.target.value)} /></label>{hasSavedValue && <label className="confidential-toggle saved-field-toggle"><input checked={(form.clearConfidentialFields ?? []).includes(field)} type="checkbox" onChange={(event) => clearSavedField(field, event.target.checked)} /><span>Clear saved value</span></label>}</div>;
            })}
          </div><div className="credential-secret-notes"><label className="field"><span>Confidential notes{secretPresence?.confidentialNotes && <small className="saved-secret-status">Saved</small>}</span><textarea autoComplete="off" maxLength={10_000} placeholder={secretPresence?.confidentialNotes ? "Leave blank to keep saved notes" : ""} rows={3} value={form.confidentialNotes} onChange={(event) => update("confidentialNotes", event.target.value)} /></label>{secretPresence?.confidentialNotes && <label className="confidential-toggle saved-field-toggle"><input checked={(form.clearConfidentialFields ?? []).includes("confidentialNotes")} type="checkbox" onChange={(event) => clearSavedField("confidentialNotes", event.target.checked)} /><span>Clear saved notes</span></label>}</div></div>
          <div className="custom-fields-editor credential-form-wide"><div className="field-section-heading"><div><h3>Additional fields</h3><p>Each field can be stored as confidential or searchable metadata.</p></div><button className="button button--secondary button--small" onClick={() => setCustomFields((current) => [...current, { name: "", value: "", confidential: true, saved: false, clearSaved: false }])} type="button"><Plus size={15} />Add field</button></div>{customFields.map((field, index) => <div className={"custom-field-row" + (field.saved ? " custom-field-row--saved" : "")} key={index}><label className="field"><span>Field name{field.saved && <small className="saved-secret-status">Saved encrypted</small>}</span><input disabled={field.saved} maxLength={80} value={field.name} onChange={(event) => updateCustom(index, { name: event.target.value })} /></label><label className="field"><span>Value</span><input autoComplete="off" maxLength={4000} placeholder={field.saved ? "Blank keeps saved value" : ""} type={field.confidential ? "password" : "text"} value={field.value} onChange={(event) => updateCustom(index, { value: event.target.value })} /></label>{field.saved ? <label className="confidential-toggle"><input checked={field.clearSaved} type="checkbox" onChange={(event) => updateCustom(index, { clearSaved: event.target.checked, ...(event.target.checked ? { value: "" } : {}) })} /><span>Clear saved value</span></label> : <><label className="confidential-toggle"><input checked={field.confidential} type="checkbox" onChange={(event) => updateCustom(index, { confidential: event.target.checked })} /><span>Encrypted</span></label><button aria-label="Remove field" className="icon-button remove-custom-field" onClick={() => setCustomFields((current) => current.filter((_, fieldIndex) => fieldIndex !== index))} type="button"><X size={16} /></button></>}</div>)}</div>
          {error && <p className="form-error credential-form-wide" role="alert">{error}</p>}
          <div className="dialog-actions credential-form-wide"><button className="button button--secondary" onClick={onClose} type="button">Cancel</button><button className="button button--primary" disabled={saving} type="submit">{saving ? "Saving…" : credential ? "Save changes" : "Add credential"}</button></div>
        </form>
      </div>
    </Modal>
  );
}
