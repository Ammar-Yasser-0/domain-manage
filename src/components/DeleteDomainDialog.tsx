import { useState } from "react";
import { AlertTriangle, CircleAlert, Globe2, Trash2, X } from "lucide-react";
import type { DomainDeletionPlan, DomainRecord } from "../types/domain";
import { Modal } from "./Modal";

interface DeleteDomainDialogProps {
  domain: DomainRecord;
  vaultUnlocked: boolean;
  onRequestUnlock: () => void;
  onClose: () => void;
  onConfirm: (plan: DomainDeletionPlan) => Promise<void>;
}

export function DeleteDomainDialog({ domain, vaultUnlocked, onRequestUnlock, onClose, onConfirm }: DeleteDomainDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [deleteCredentials, setDeleteCredentials] = useState(false);

  async function handleDelete() {
    if (!vaultUnlocked) {
      setError("Unlock the credential vault before permanently deleting records.");
      onRequestUnlock();
      return;
    }
    setDeleting(true);
    setError("");
    try {
      await onConfirm({
        deleteCredentials,
        expectedCredentialCount: domain.credentialCount,
        expectedRenewalHistoryCount: domain.renewalHistoryCount,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The domain could not be deleted. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Modal open onClose={onClose} titleId="delete-domain-title">
      <div className="modal-card">
        <div className="modal-heading">
          <span className="modal-heading-icon modal-heading-icon--red"><AlertTriangle size={22} aria-hidden="true" /></span>
          <div><h2 id="delete-domain-title">Delete domain permanently?</h2><p>This cannot be undone.</p></div>
          <button aria-label="Close dialog" className="icon-button modal-close" onClick={onClose} type="button"><X size={19} aria-hidden="true" /></button>
        </div>
        <div className="delete-summary"><span className="mini-globe"><Globe2 size={17} aria-hidden="true" /></span><strong>{domain.domainName}</strong></div>
        <div className="delete-record-counts" aria-label="Records associated with this domain">
          <span><strong>1</strong> domain</span>
          <span><strong>{domain.renewalHistoryCount}</strong> renewal history entries</span>
          <span><strong>{domain.credentialCount}</strong> linked credentials</span>
        </div>
        <p className="permanent-delete-copy">All {domain.renewalHistoryCount} renewal history {domain.renewalHistoryCount === 1 ? "entry is" : "entries are"} also permanently deleted with this domain.</p>
        {domain.credentialCount > 0 ? (
          <fieldset className="delete-strategies">
            <legend>Linked credentials</legend>
            <label className="delete-strategy">
              <input checked={!deleteCredentials} onChange={() => setDeleteCredentials(false)} type="radio" value="keep" />
              <span><strong>Keep credentials</strong><small>Keep all {domain.credentialCount} linked credentials, including archived ones, and remove only their association with this domain.</small></span>
            </label>
            <label className="delete-strategy">
              <input checked={deleteCredentials} onChange={() => setDeleteCredentials(true)} type="radio" value="delete" />
              <span><strong>Also permanently delete linked credentials</strong><small>Remove their encrypted values and confidential fields, including archived records.</small></span>
            </label>
          </fieldset>
        ) : <p className="permanent-delete-copy">No credentials are linked to this domain.</p>}
        {error && <p className="form-error" role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</p>}
        <div className="dialog-actions">
          <button className="button button--secondary" onClick={onClose} type="button">Cancel</button>
          <button className="button button--danger" disabled={deleting} onClick={() => void handleDelete()} type="button"><Trash2 size={16} aria-hidden="true" />{deleting ? "Deleting…" : "Delete permanently"}</button>
        </div>
      </div>
    </Modal>
  );
}
