import { useState } from "react";
import { AlertTriangle, CircleAlert, KeyRound, X } from "lucide-react";
import type { CredentialRecord } from "../types/credential";
import { Modal } from "./Modal";

interface PermanentDeleteCredentialDialogProps {
  credential: CredentialRecord;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function PermanentDeleteCredentialDialog({ credential, onClose, onConfirm }: PermanentDeleteCredentialDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  async function handleDelete() {
    setDeleting(true);
    setError("");
    try {
      await onConfirm();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The credential could not be deleted. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Modal open onClose={onClose} titleId="delete-credential-title">
      <div className="modal-card">
        <div className="modal-heading">
          <span className="modal-heading-icon modal-heading-icon--red"><AlertTriangle size={22} aria-hidden="true" /></span>
          <div><h2 id="delete-credential-title">Delete credential permanently?</h2><p>This cannot be undone.</p></div>
          <button aria-label="Close dialog" className="icon-button modal-close" onClick={onClose} type="button"><X size={19} aria-hidden="true" /></button>
        </div>
        <div className="delete-summary"><span className="mini-globe"><KeyRound size={17} aria-hidden="true" /></span><strong>{credential.name}</strong></div>
        <div className="permanent-delete-copy">
          <p>This removes the credential and its encrypted passwords, API keys, tokens, confidential notes, and confidential custom fields.</p>
          <p>Its activity history remains without the credential or any secret values. Archived credentials are deleted the same way.</p>
        </div>
        {error && <p className="form-error" role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</p>}
        <div className="dialog-actions">
          <button className="button button--secondary" onClick={onClose} type="button">Cancel</button>
          <button className="button button--danger" disabled={deleting} onClick={() => void handleDelete()} type="button">{deleting ? "Deleting…" : "Delete permanently"}</button>
        </div>
      </div>
    </Modal>
  );
}
