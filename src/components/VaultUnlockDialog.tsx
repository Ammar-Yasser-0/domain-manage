import { useEffect, useState, type FormEvent } from "react";
import { CircleAlert, LockKeyhole, X } from "lucide-react";
import { Modal } from "./Modal";

interface VaultUnlockDialogProps {
  open: boolean;
  onClose: () => void;
  onUnlock: (password: string) => Promise<void>;
}

export function VaultUnlockDialog({ open, onClose, onUnlock }: VaultUnlockDialogProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (!open) {
      setPassword("");
      setError("");
    }
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setUnlocking(true);
    try {
      await onUnlock(password);
      setPassword("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The vault could not be unlocked.");
      setPassword("");
    } finally {
      setUnlocking(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} titleId="vault-unlock-title">
      <div className="modal-card">
        <div className="modal-heading"><span className="modal-heading-icon modal-heading-icon--teal"><LockKeyhole size={22} aria-hidden="true" /></span><div><h2 id="vault-unlock-title">Unlock credential vault</h2><p>Enter the separate vault password to view confidential values.</p></div><button aria-label="Close dialog" className="icon-button modal-close" onClick={onClose} type="button"><X size={19} aria-hidden="true" /></button></div>
        <form className="dialog-form" onSubmit={(event) => void handleSubmit(event)}>
          <label className="field"><span>Vault password</span><input autoComplete="current-password" autoFocus type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          {error && <p className="form-error" role="alert"><CircleAlert size={16} aria-hidden="true" />{error}</p>}
          <div className="dialog-actions"><button className="button button--secondary" onClick={onClose} type="button">Cancel</button><button className="button button--primary" disabled={unlocking || !password} type="submit">{unlocking ? "Unlocking…" : "Unlock vault"}</button></div>
        </form>
      </div>
    </Modal>
  );
}
