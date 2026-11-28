import { useState, type FormEvent } from "react";
import { Building2, CircleAlert, X } from "lucide-react";
import type { ClientInput, ClientRecord } from "../types/client";
import { Modal } from "./Modal";

interface ClientFormDialogProps {
  client?: ClientRecord;
  onClose: () => void;
  onSubmit: (input: ClientInput) => Promise<void>;
}

export function ClientFormDialog({ client, onClose, onSubmit }: ClientFormDialogProps) {
  const [form, setForm] = useState<ClientInput>({
    name: client?.name ?? "",
    contactPerson: client?.contactPerson ?? "",
    email: client?.email ?? "",
    phone: client?.phone ?? "",
    website: client?.website ?? "",
    status: client?.status ?? "active",
    notes: client?.notes ?? "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!form.name.trim()) {
      setError("Enter a client or company name.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit({ ...form, name: form.name.trim() });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The client could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function update<K extends keyof ClientInput>(field: K, value: ClientInput[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setError("");
  }

  return (
    <Modal open onClose={onClose} titleId="client-form-title">
      <div className="modal-card">
        <div className="modal-heading">
          <span className="modal-heading-icon modal-heading-icon--teal"><Building2 size={22} aria-hidden="true" /></span>
          <div><h2 id="client-form-title">{client ? "Edit client" : "Add client"}</h2><p>Keep client contact details and general notes together.</p></div>
          <button aria-label="Close dialog" className="icon-button modal-close" onClick={onClose} type="button"><X size={19} aria-hidden="true" /></button>
        </div>
        <form className="dialog-form client-form-grid" onSubmit={(event) => void handleSubmit(event)}>
          <label className="field"><span>Client or company name</span><input autoFocus maxLength={160} required value={form.name} onChange={(event) => update("name", event.target.value)} /></label>
          <label className="field"><span>Contact person</span><input maxLength={160} value={form.contactPerson} onChange={(event) => update("contactPerson", event.target.value)} /></label>
          <label className="field"><span>Email</span><input autoComplete="email" maxLength={254} type="email" value={form.email} onChange={(event) => update("email", event.target.value)} /></label>
          <label className="field"><span>Phone</span><input autoComplete="tel" maxLength={80} type="tel" value={form.phone} onChange={(event) => update("phone", event.target.value)} /></label>
          <label className="field"><span>Company website</span><input autoComplete="url" maxLength={2048} placeholder="https://example.com" type="url" value={form.website} onChange={(event) => update("website", event.target.value)} /></label>
          <label className="field"><span>Status</span><select value={form.status} onChange={(event) => update("status", event.target.value as ClientInput["status"])}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          <label className="field client-form-wide"><span>General notes</span><textarea maxLength={10_000} rows={4} value={form.notes} onChange={(event) => update("notes", event.target.value)} /></label>
          {error && <p className="form-error client-form-wide" role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</p>}
          <div className="dialog-actions client-form-wide"><button className="button button--secondary" onClick={onClose} type="button">Cancel</button><button className="button button--primary" disabled={saving} type="submit">{saving ? "Saving…" : client ? "Save changes" : "Add client"}</button></div>
        </form>
      </div>
    </Modal>
  );
}
