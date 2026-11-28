import { useState } from "react";
import { AlertTriangle, CircleAlert, X } from "lucide-react";
import type { ClientDeletionPlan, ClientDeletionStrategy, ClientRecord } from "../types/client";
import { Modal } from "./Modal";

interface PermanentDeleteClientDialogProps {
  client: ClientRecord;
  replacementClients: ClientRecord[];
  onClose: () => void;
  onConfirm: (plan: ClientDeletionPlan) => Promise<void>;
}

export function PermanentDeleteClientDialog({ client, replacementClients, onClose, onConfirm }: PermanentDeleteClientDialogProps) {
  const [strategy, setStrategy] = useState<ClientDeletionStrategy>("keep-domains");
  const [replacementClientId, setReplacementClientId] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const credentialCount = client.credentialCount + client.archivedCredentialCount;
  const needsReplacement = strategy === "keep-domains" && credentialCount > 0;

  async function handleDelete() {
    if (needsReplacement && !replacementClientId) {
      setError("Choose an active client for the credentials, or choose a deletion option.");
      return;
    }
    setDeleting(true);
    setError("");
    try {
      await onConfirm({
        strategy,
        ...(needsReplacement ? { replacementClientId } : {}),
        expectedDomainCount: client.domainCount,
        expectedCredentialCount: credentialCount,
        expectedRenewalHistoryCount: client.renewalHistoryCount,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The client could not be deleted. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Modal open onClose={onClose} titleId="delete-client-title">
      <div className="modal-card permanent-delete-client-card">
        <div className="modal-heading">
          <span className="modal-heading-icon modal-heading-icon--red"><AlertTriangle size={22} aria-hidden="true" /></span>
          <div><h2 id="delete-client-title">Delete client permanently?</h2><p>Review what happens to its associated records.</p></div>
          <button aria-label="Close dialog" className="icon-button modal-close" onClick={onClose} type="button"><X size={19} aria-hidden="true" /></button>
        </div>
        <div className="delete-summary"><span className="mini-globe"><AlertTriangle size={17} aria-hidden="true" /></span><strong>{client.name}</strong></div>
        <div className="delete-record-counts" aria-label="Records associated with this client">
          <span><strong>{client.domainCount}</strong> domains</span>
          <span><strong>{credentialCount}</strong> credentials, including archived</span>
          <span><strong>{client.renewalHistoryCount}</strong> renewal history entries</span>
        </div>
        <fieldset className="delete-strategies">
          <legend>Associated records</legend>
          <label className="delete-strategy">
            <input checked={strategy === "keep-domains"} onChange={() => setStrategy("keep-domains")} type="radio" value="keep-domains" />
            <span><strong>Keep domains and their renewal history</strong><small>Domains become unassigned. If credentials exist, reassign them to an active client and keep them at client level.</small></span>
          </label>
          {credentialCount > 0 && <label className="delete-strategy">
            <input checked={strategy === "keep-domains-delete-credentials"} onChange={() => setStrategy("keep-domains-delete-credentials")} type="radio" value="keep-domains-delete-credentials" />
            <span><strong>Keep domains; permanently delete credentials</strong><small>All associated credentials, including archived records and encrypted values, are removed. Domains become unassigned.</small></span>
          </label>}
          <label className="delete-strategy">
            <input checked={strategy === "delete-associated-records"} onChange={() => setStrategy("delete-associated-records")} type="radio" value="delete-associated-records" />
            <span><strong>Delete all associated records</strong><small>Permanently delete domains, their renewal history, and credentials, including archived credentials and encrypted values.</small></span>
          </label>
        </fieldset>
        {needsReplacement && <label className="field permanent-delete-reassignment"><span>Reassign credentials to</span><select value={replacementClientId} onChange={(event) => setReplacementClientId(event.target.value)}><option value="">Choose an active client…</option>{replacementClients.map((replacement) => <option key={replacement.id} value={replacement.id}>{replacement.name}</option>)}</select>{replacementClients.length === 0 && <small>No other active client is available. Choose an option that deletes the associated credentials.</small>}</label>}
        <p className="permanent-delete-copy">The client's contact details, notes, and any encrypted private notes will also be removed. This action cannot be undone.</p>
        {error && <p className="form-error" role="alert"><CircleAlert size={17} aria-hidden="true" />{error}</p>}
        <div className="dialog-actions">
          <button className="button button--secondary" onClick={onClose} type="button">Cancel</button>
          <button className="button button--danger" disabled={deleting || (needsReplacement && !replacementClientId)} onClick={() => void handleDelete()} type="button">{deleting ? "Deleting…" : "Delete permanently"}</button>
        </div>
      </div>
    </Modal>
  );
}
