import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Clock3,
  Globe2,
  LockKeyhole,
  LogOut,
  LoaderCircle,
  Plus,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import {
  createDomain,
  deleteDomain,
  downloadDomainsCsv,
  getSessionStatus,
  getDomains,
  login,
  logout,
  renewDomain,
  updateDomain,
  getClients,
  getVaultStatus,
  unlockVault,
  lockVault,
  recordVaultActivity,
} from "./lib/api";
import { getCairoToday } from "./lib/domain-date";
import { countDomains, type DomainFilter } from "./lib/domain-list";
import { formatDate } from "./lib/format";
import type {
  DateOnly,
  DomainDeletionPlan,
  DomainInput,
  DomainRecord,
} from "./types/domain";
import { DeleteDomainDialog } from "./components/DeleteDomainDialog";
import { DomainFormDialog } from "./components/DomainFormDialog";
import { DomainTable } from "./components/DomainTable";
import { HistoryDialog } from "./components/HistoryDialog";
import { LoginPage } from "./components/LoginPage";
import { RenewalDialog } from "./components/RenewalDialog";
import { StatCard } from "./components/StatCard";
import { Toast, type ToastMessage } from "./components/Toast";
import { ClientManager } from "./components/ClientManager";
import { CredentialManager } from "./components/CredentialManager";
import { VaultUnlockDialog } from "./components/VaultUnlockDialog";
import type { ClientRecord } from "./types/client";

type MainView = "domains" | "clients" | "credentials";

type DialogState =
  | { type: "form"; mode: "add" }
  | { type: "form"; mode: "edit"; domain: DomainRecord }
  | { type: "renew"; domain: DomainRecord }
  | { type: "delete"; domain: DomainRecord }
  | { type: "history"; domain: DomainRecord }
  | null;

export default function App() {
  const [authState, setAuthState] = useState<
    "checking" | "unauthenticated" | "authenticated" | "unconfigured" | "unavailable"
  >("checking");
  const [loginNotice, setLoginNotice] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [domains, setDomains] = useState<DomainRecord[]>([]);
  const [today, setToday] = useState<DateOnly>(() => getCairoToday());
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<DomainFilter>("all");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [view, setView] = useState<MainView>("domains");
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [vaultConfigured, setVaultConfigured] = useState(false);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [vaultUnlockOpen, setVaultUnlockOpen] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [initialCredentialClientId, setInitialCredentialClientId] = useState<string | undefined>();
  const lastVaultActivity = useRef(Date.now());
  const lastVaultPing = useRef(0);
  const securityChannel = useRef<BroadcastChannel | null>(null);

  const loadDomains = useCallback(async (showLoading: boolean) => {
    if (showLoading) {
      setLoading(true);
    }

    setLoadError("");

    try {
      const response = await getDomains();
      setDomains(response.items);
      setToday(response.today);
      setHasLoaded(true);
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "The domain list could not be loaded. Please try again.",
      );
      setHasLoaded(true);
    } finally {
      if (showLoading) {
        setLoading(false);
      }
    }
  }, []);

  const loadClients = useCallback(async () => {
    try {
      const response = await getClients({ archived: "all" });
      setClients(response.items);
    } catch {
      setClients([]);
    }
  }, []);

  const handleVaultLock = useCallback(async () => {
    if (!vaultUnlocked) return;
    setVaultBusy(true);
    try {
      await lockVault();
    } catch (error) {
      setToast({
        kind: "error",
        text: error instanceof Error ? error.message : "The vault lock could not be confirmed.",
      });
    } finally {
      setVaultUnlocked(false);
      window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      setVaultBusy(false);
    }
  }, [vaultUnlocked]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;

    const channel = new BroadcastChannel("domainflow-security");
    securityChannel.current = channel;

    const relayVaultLock = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.fromBroadcast) return;
      channel.postMessage({ type: "vault-locked" });
    };
    const relaySessionExpiry = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.fromBroadcast) return;
      channel.postMessage({ type: "auth-expired" });
    };
    const receiveSecuritySignal = (event: MessageEvent<unknown>) => {
      if (typeof event.data !== "object" || event.data === null || !("type" in event.data)) return;
      const type = (event.data as { type?: unknown }).type;
      if (type === "vault-locked") {
        window.dispatchEvent(new CustomEvent("domainflow:vault-locked", { detail: { fromBroadcast: true } }));
      } else if (type === "auth-expired") {
        window.dispatchEvent(new CustomEvent("domainflow:auth-expired", { detail: { fromBroadcast: true } }));
      } else if (type === "logout") {
        window.dispatchEvent(new CustomEvent("domainflow:auth-expired", {
          detail: { fromBroadcast: true, reason: "logout" },
        }));
      }
    };

    window.addEventListener("domainflow:vault-locked", relayVaultLock);
    window.addEventListener("domainflow:auth-expired", relaySessionExpiry);
    channel.addEventListener("message", receiveSecuritySignal);

    return () => {
      window.removeEventListener("domainflow:vault-locked", relayVaultLock);
      window.removeEventListener("domainflow:auth-expired", relaySessionExpiry);
      channel.removeEventListener("message", receiveSecuritySignal);
      channel.close();
      if (securityChannel.current === channel) securityChannel.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;

    void getSessionStatus()
      .then((status) => {
        if (!active) {
          return;
        }

        setAuthState(
          !status.configured
            ? "unconfigured"
            : status.authenticated
              ? "authenticated"
              : "unauthenticated",
        );
      })
      .catch(() => {
        if (active) {
          setAuthState("unavailable");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authState === "authenticated") {
      void loadDomains(true);
      void loadClients();
      void getVaultStatus().then((status) => {
        setVaultConfigured(status.configured);
        setVaultUnlocked(status.unlocked);
        lastVaultActivity.current = Date.now();
      }).catch(() => {
        setVaultConfigured(false);
        setVaultUnlocked(false);
      });
    }
  }, [authState, loadDomains, loadClients]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    function handleExpiredSession(event: Event) {
      const reason = event instanceof CustomEvent ? event.detail?.reason : undefined;
      window.dispatchEvent(new CustomEvent("domainflow:vault-locked", { detail: { fromBroadcast: true } }));
      setAuthState("unauthenticated");
      setDomains([]);
      setClients([]);
      setDialog(null);
      setHasLoaded(false);
      setLoginNotice(reason === "logout" ? "" : "Your session expired. Sign in again to continue.");
      setToast(null);
      setVaultUnlocked(false);
    }

    window.addEventListener("domainflow:auth-expired", handleExpiredSession);
    return () => window.removeEventListener("domainflow:auth-expired", handleExpiredSession);
  }, []);

  useEffect(() => {
    function showDomains() { setView("domains"); }
    function lockOnUnauthorized() { setVaultUnlocked(false); }
    window.addEventListener("domainflow:show-domains", showDomains);
    window.addEventListener("domainflow:vault-locked", lockOnUnauthorized);
    return () => {
      window.removeEventListener("domainflow:show-domains", showDomains);
      window.removeEventListener("domainflow:vault-locked", lockOnUnauthorized);
    };
  }, []);

  useEffect(() => {
    if (!vaultUnlocked || authState !== "authenticated") return;
    let lockTimer = 0;
    let pingBusy = false;
    const idleLimit = 10 * 60 * 1000;
    const lockForIdle = () => {
      if (Date.now() - lastVaultActivity.current >= idleLimit) void handleVaultLock();
      else scheduleLock();
    };
    const scheduleLock = () => {
      window.clearTimeout(lockTimer);
      lockTimer = window.setTimeout(lockForIdle, idleLimit - (Date.now() - lastVaultActivity.current));
    };
    const recordActivity = () => {
      lastVaultActivity.current = Date.now();
      scheduleLock();
      if (!pingBusy && Date.now() - lastVaultPing.current >= 60_000) {
        pingBusy = true;
        lastVaultPing.current = Date.now();
        void recordVaultActivity().catch((error: unknown) => {
          if ((error as { status?: number }).status === 423) {
            setVaultUnlocked(false);
            window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
          }
        }).finally(() => { pingBusy = false; });
      }
    };
    const checkAfterFocus = () => {
      if (Date.now() - lastVaultActivity.current >= idleLimit) void handleVaultLock();
      else scheduleLock();
    };
    scheduleLock();
    window.addEventListener("pointerdown", recordActivity);
    window.addEventListener("keydown", recordActivity);
    window.addEventListener("touchstart", recordActivity);
    window.addEventListener("focus", checkAfterFocus);
    return () => {
      window.clearTimeout(lockTimer);
      window.removeEventListener("pointerdown", recordActivity);
      window.removeEventListener("keydown", recordActivity);
      window.removeEventListener("touchstart", recordActivity);
      window.removeEventListener("focus", checkAfterFocus);
    };
  }, [vaultUnlocked, authState, handleVaultLock]);

  useEffect(() => {
    if (authState !== "authenticated") {
      return;
    }

    function verifyCurrentSession() {
      void getSessionStatus()
        .then((status) => {
          if (!status.authenticated) {
            window.dispatchEvent(new CustomEvent("domainflow:auth-expired"));
          }
        })
        .catch(() => undefined);
    }

    const interval = window.setInterval(verifyCurrentSession, 60_000);
    window.addEventListener("focus", verifyCurrentSession);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", verifyCurrentSession);
    };
  }, [authState]);

  useEffect(() => {
    if (!toast) {
      return;
    }

    const timeout = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const counts = useMemo(() => countDomains(domains, today), [domains, today]);

  async function handleSaveDomain(input: DomainInput) {
    if (!dialog || dialog.type !== "form") {
      return;
    }

    if (dialog.mode === "add") {
      const response = await createDomain(input);
      setDomains((current) => [response.item, ...current]);
      setFilter("all");
      setDialog(null);
      setToast({ kind: "success", text: "Domain added successfully." });
    } else {
      const response = await updateDomain(dialog.domain.id, input);
      setDomains((current) =>
        current.map((domain) =>
          domain.id === response.item.id ? response.item : domain,
        ),
      );
      setDialog(null);
      setToast({ kind: "success", text: "Domain details updated." });
    }

    void loadDomains(false);
    void loadClients();
  }

  async function handleRenewDomain(years: number) {
    if (!dialog || dialog.type !== "renew") {
      return;
    }

    const response = await renewDomain(dialog.domain.id, years);
    setDomains((current) =>
      current.map((domain) =>
        domain.id === response.item.id ? response.item : domain,
      ),
    );
    setDialog(null);
    setToast({
      kind: "success",
      text:
        "Renewal recorded. New expiration: " +
        formatDate(response.item.expirationDate) +
        ".",
    });
    void loadDomains(false);
  }

  async function handleDeleteDomain(plan: DomainDeletionPlan) {
    if (!dialog || dialog.type !== "delete") {
      return;
    }

    const domainName = dialog.domain.domainName;
    await deleteDomain(dialog.domain.id, plan);
    setDomains((current) =>
      current.filter((domain) => domain.id !== dialog.domain.id),
    );
    setDialog(null);
    setToast({ kind: "success", text: domainName + " was permanently deleted." });
    void loadDomains(false);
    void loadClients();
  }

  function selectFilter(nextFilter: DomainFilter) {
    setFilter(nextFilter);
  }

  async function handleLogin(password: string) {
    await login(password);
    setLoginNotice("");
    setDomains([]);
    setHasLoaded(false);
    setVaultUnlocked(false);
    setView("domains");
    setAuthState("authenticated");
  }

  async function handleVaultUnlock(password: string) {
    if (!vaultConfigured) throw new Error("Vault environment settings are not configured yet.");
    await unlockVault(password);
    lastVaultActivity.current = Date.now();
    lastVaultPing.current = Date.now();
    setVaultUnlocked(true);
    setVaultUnlockOpen(false);
    window.dispatchEvent(new CustomEvent("domainflow:vault-unlocked"));
  }

  async function handleLogout() {
    if (loggingOut) {
      return;
    }

    setLoggingOut(true);

    try {
      await logout();
      securityChannel.current?.postMessage({ type: "logout" });
      window.dispatchEvent(new CustomEvent("domainflow:vault-locked"));
      setDomains([]);
      setClients([]);
      setHasLoaded(false);
      setDialog(null);
      setToast(null);
      setLoginNotice("");
      setVaultUnlocked(false);
      setView("domains");
      setAuthState("unauthenticated");
    } catch (error) {
      setToast({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not log out. Please try again.",
      });
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleExport() {
    try {
      const csv = await downloadDomainsCsv();
      const url = URL.createObjectURL(csv);
      const link = document.createElement("a");
      link.href = url;
      link.download = "domainflow-domains.csv";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setToast({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not download the export.",
      });
    }
  }

  if (authState !== "authenticated") {
    if (authState === "checking") {
      return (
        <main className="login-loading" aria-live="polite">
          <span className="login-brand-icon">
            <Globe2 size={29} strokeWidth={1.8} aria-hidden="true" />
          </span>
          <LoaderCircle className="login-spinner" size={22} aria-hidden="true" />
          <p>Opening your private workspace…</p>
        </main>
      );
    }

    return (
      <LoginPage
        configured={authState !== "unconfigured"}
        notice={loginNotice || (authState === "unavailable" ? "Could not check your session. You can still try signing in." : "")}
        onLogin={handleLogin}
      />
    );
  }

  const statValue = (value: number) => (hasLoaded ? value : "—");

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <a aria-label="DomainFlow home" className="brand" href="/">
            <span className="brand-icon">
              <Globe2 size={29} strokeWidth={1.8} aria-hidden="true" />
            </span>
            <strong>DomainFlow</strong>
          </a>
          <span aria-hidden="true" className="brand-divider" />
          <span className="product-label">Client and Domain Manager</span>
          <nav aria-label="Main navigation" className="primary-nav">
            {(["domains", "clients", "credentials"] as const).map((item) => (
              <button
                aria-current={view === item ? "page" : undefined}
                className={view === item ? "is-selected" : ""}
                key={item}
                onClick={() => {
                  if (item === "credentials") setInitialCredentialClientId(undefined);
                  setDialog(null);
                  setView(item);
                }}
                type="button"
              >
                {item === "domains" ? "Domains" : item === "clients" ? "Clients" : "Credentials"}
              </button>
            ))}
          </nav>
          <div className="topbar-spacer" />
          {vaultConfigured && (
            <button
              aria-label={vaultUnlocked ? "Lock credential vault" : "Unlock credential vault"}
              className={"vault-topbar-button " + (vaultUnlocked ? "is-unlocked" : "")}
              disabled={vaultBusy}
              onClick={() => vaultUnlocked ? void handleVaultLock() : setVaultUnlockOpen(true)}
              title={vaultUnlocked ? "Lock vault" : "Unlock vault"}
              type="button"
            >
              <LockKeyhole size={15} aria-hidden="true" />
              <span>{vaultUnlocked ? "Lock vault" : "Unlock vault"}</span>
            </button>
          )}
          <div aria-label="Private workspace" className="workspace-badge">
            <LockKeyhole size={17} aria-hidden="true" />
            <span>Private workspace</span>
            <ChevronDown size={16} aria-hidden="true" />
          </div>
          <span aria-hidden="true" className="topbar-divider" />
          <button
            aria-label="Log out of DomainFlow"
            className="account-display logout-button"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
            title="Log out"
            type="button"
          >
            {loggingOut ? (
              <LoaderCircle className="login-spinner" size={18} aria-hidden="true" />
            ) : (
              <LogOut size={18} aria-hidden="true" />
            )}
            <span>Log out</span>
          </button>
        </div>
      </header>

      <main className="dashboard-main mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8">
        {view === "domains" && <>
        <section aria-labelledby="page-title" className="page-heading">
          <div className="page-heading-copy">
            <p className="eyebrow">Overview</p>
            <h1 id="page-title">Domain renewals</h1>
            <p className="page-description">
              Stay ahead of every expiration, all in one place.
            </p>
          </div>
          <button
            className="button button--primary add-domain-button"
            onClick={() => setDialog({ type: "form", mode: "add" })}
            type="button"
          >
            <Plus size={20} strokeWidth={2.3} aria-hidden="true" />
            Add domain
          </button>
        </section>

        <section aria-label="Domain overview" className="stats-grid">
          <StatCard
            filter="all"
            icon={Globe2}
            label="Total domains"
            onClick={selectFilter}
            selected={filter === "all"}
            tone="blue"
            value={statValue(counts.all)}
          />
          <StatCard
            filter="active"
            icon={CheckCircle2}
            label="Active"
            onClick={selectFilter}
            selected={filter === "active"}
            tone="green"
            value={statValue(counts.active)}
          />
          <StatCard
            filter="expiring-soon"
            icon={Clock3}
            label="Expiring soon"
            onClick={selectFilter}
            selected={filter === "expiring-soon"}
            tone="amber"
            value={statValue(counts["expiring-soon"])}
          />
          <StatCard
            filter="expired"
            icon={TriangleAlert}
            label="Expired"
            onClick={selectFilter}
            selected={filter === "expired"}
            tone="red"
            value={statValue(counts.expired)}
          />
        </section>

        <DomainTable
          domains={domains}
          filter={filter}
          loadError={loadError}
          loading={loading}
          onAdd={() => setDialog({ type: "form", mode: "add" })}
          onDelete={(domain) => setDialog({ type: "delete", domain })}
          onEdit={(domain) => setDialog({ type: "form", mode: "edit", domain })}
          onExport={handleExport}
          onFilterChange={selectFilter}
          onHistory={(domain) => setDialog({ type: "history", domain })}
          onRenew={(domain) => setDialog({ type: "renew", domain })}
          onRetry={() => void loadDomains(true)}
          today={today}
        />

        <footer className="page-footer">
          <span className="footer-lock">
            <ShieldCheck size={15} aria-hidden="true" />
            Private by design
          </span>
          <span>Dates are evaluated in Africa/Cairo.</span>
        </footer>
        </>}
        {view === "clients" && (
          <ClientManager
            onClientsChanged={() => { void loadClients(); void loadDomains(false); }}
            onOpenCredentials={(clientId) => {
              setInitialCredentialClientId(clientId);
              setView("credentials");
            }}
            onRequestUnlock={() => {
              if (vaultConfigured) setVaultUnlockOpen(true);
              else setToast({ kind: "error", text: "Vault settings are not configured yet." });
            }}
            vaultUnlocked={vaultUnlocked}
          />
        )}
        {view === "credentials" && (
          <CredentialManager
            clients={clients}
            domains={domains}
            initialClientId={initialCredentialClientId}
            onRequestUnlock={() => {
              if (vaultConfigured) setVaultUnlockOpen(true);
              else setToast({ kind: "error", text: "Vault settings are not configured yet." });
            }}
            onRecordsChanged={() => { void loadClients(); void loadDomains(false); }}
            vaultConfigured={vaultConfigured}
            vaultUnlocked={vaultUnlocked}
          />
        )}
      </main>

      {view === "domains" && dialog?.type === "form" && (
        <DomainFormDialog
          clients={clients}
          domain={dialog.mode === "edit" ? dialog.domain : undefined}
          mode={dialog.mode}
          onClose={() => setDialog(null)}
          onSubmit={handleSaveDomain}
        />
      )}
      {view === "domains" && dialog?.type === "renew" && (
        <RenewalDialog
          domain={dialog.domain}
          onClose={() => setDialog(null)}
          onHistory={() => setDialog({ type: "history", domain: dialog.domain })}
          onSubmit={handleRenewDomain}
        />
      )}
      {view === "domains" && dialog?.type === "delete" && (
        <DeleteDomainDialog
          domain={dialog.domain}
          vaultUnlocked={vaultUnlocked}
          onRequestUnlock={() => {
            if (vaultConfigured) setVaultUnlockOpen(true);
            else setToast({ kind: "error", text: "Vault settings are not configured yet." });
          }}
          onClose={() => setDialog(null)}
          onConfirm={handleDeleteDomain}
        />
      )}
      {view === "domains" && dialog?.type === "history" && (
        <HistoryDialog
          domain={dialog.domain}
          onClose={() => setDialog(null)}
        />
      )}
      <VaultUnlockDialog
        open={vaultUnlockOpen}
        onClose={() => setVaultUnlockOpen(false)}
        onUnlock={handleVaultUnlock}
      />
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
