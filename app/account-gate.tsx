"use client";
// Once Neon Auth is configured the game starts with a login: Google, or username and password (no e-mail involved).
// Every account has a profile with a unique username and a display name; Google accounts create it after their
// first login, username accounts when they register. Before the game starts, the account's cloud save is written
// to localStorage; while it runs, CloudSync uploads every change. A guest plays single player only, with a save
// in this browser; signing in later takes that save into a new account.
import { createContext, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { authErrorMessage, refreshAuthSession, registerWithUsername, signInWithGoogle, signInWithUsername, signOutOfAuth } from "./auth/browser";
import { REPLACE_EVIDENCE_KEY, REPLACE_PENDING_KEY } from "./game/persistence";
import { browserAuthMode } from "./auth/config";
import { adoptOwnUpload, applyCloudSave, clearLocalAccountData, CloudApplyError, cloudReplacementUnresolved, CloudSync, replacementView, FLUSH_SAVE_EVENT, fetchCloudSave, holdsOtherAccountSave, NEWER_VERSION_MESSAGE, planInitialSync, readCloudMeta, readCloudMetaOwner, readLocalSaveKeys, recoverReplacement, REPLACE_UNRESOLVED_MESSAGE, reportSyncProblem, settleFileReplacement, CLOUD_BUSY_MESSAGE, STORAGE_FULL_MESSAGE, writeCloudMeta } from "./cloud-sync";
import type { CloudSaveState } from "./cloud-sync";
import { cleanCloudSaveKeys, summarizeSave } from "./cloud-save-rules";
import type { SaveSummary } from "./cloud-save-rules";
import { PLAYER_NAME_KEY } from "./game/constants";
import { downloadSaveFile } from "./game/save-export";
import { isSaveFromNewerVersion } from "./game/save-schema";
import { resumeLocalPersistence, suspendLocalPersistence } from "./game/persistence";
import { exportCurrentSave } from "./save-file-export";
import { runCloudWriter, withAdoptablePendingGame } from "./cloud-save-lock";
import { cleanDisplayName, DISPLAY_NAME_MAX, displayNameError, PASSWORD_MAX, PASSWORD_MIN, passwordError, USERNAME_MAX, usernameError } from "./profile-rules";
import type { PublicProfile } from "./profile-rules";
import { localizeText, t } from "./i18n/runtime";
import { useLocale } from "./i18n/use-locale";
import { LanguagePicker } from "./i18n/language-picker";

export type AccountContextValue = {
  /** The game account ID (not the ID of the login). */
  userId: string;
  /** The Google address; null for accounts with username and password. */
  email: string | null;
  /** Signs in with username and password (and may change that password). */
  passwordLogin: boolean;
  profile: PublicProfile;
  setProfile: (profile: PublicProfile) => void;
  /** Saves a last time, forgets the account's save on this device and signs out. */
  signOut: () => Promise<void>;
  /** Deletes profile, cloud save and login; the username is the confirmation. */
  deleteProfile: (confirm: string) => Promise<void>;
};

/** null in local development without login, where the game runs without an account as before, and for guests. */
export const AccountContext = createContext<AccountContextValue | null>(null);

/** Set while a guest plays: single player only, and a way to the login. */
export type GuestContextValue = { signIn: () => void };
export const GuestContext = createContext<GuestContextValue | null>(null);

/** Remembers on this device that the player chose to play as a guest. */
const GUEST_MODE_KEY = "goalClickerGuestModeV1";

const PROFILE_CACHE_KEY = "goalClickerProfileCacheV1";
const LOGIN_MESSAGES: Record<string, string> = {
  abgebrochen: "Die Anmeldung wurde abgebrochen.",
  fehler: "Die Anmeldung hat nicht geklappt. Bitte erneut versuchen.",
  "nicht-konfiguriert": "Der Login ist auf diesem Server noch nicht eingerichtet.",
  vergeben: "Dieses Google Konto gehört schon zu einem anderen Spielerkonto.",
  geloescht: "Dein Profil, dein Spielstand und dein Login sind gelöscht.",
  loeschauftrag: "Dein Profil und dein Spielstand sind gelöscht. Dein Login ist gesperrt und wird vom Besitzer des Spiels endgültig entfernt.",
};

type SessionUser = { id: string; email: string | null; passwordLogin: boolean; suggestedName: string };
type Phase =
  | { name: "checking" }
  | { name: "signed-out"; message?: string }
  | { name: "guest" }
  | { name: "profile"; user: SessionUser }
  | { name: "unreachable"; message: string; user: SessionUser | null; offlineProfile: PublicProfile | null }
  | { name: "deletion"; message: string }
  // A save from a newer version of the game is in this browser or the cloud: this (older) page must not touch it.
  | { name: "outdated" }
  // The browser storage could not take the account's save; nothing was replaced.
  | { name: "storage-full"; user: SessionUser; profile: PublicProfile }
  // Another tab held the save lock too long (or its last save had not arrived): the sign in decided and replaced nothing.
  | { name: "save-busy"; user: SessionUser; profile: PublicProfile }
  // Replacing the save failed and the previous save could not be verified: nothing starts, saves or uploads.
  | { name: "replace-unresolved"; userId: string | null }
  // A guest's save meets an account that already has a different save: the player chooses.
  | { name: "choose-save"; user: SessionUser; profile: PublicProfile; cloud: CloudSaveState; local: SaveSummary | null; account: SaveSummary | null }
  | { name: "ready"; user: SessionUser; profile: PublicProfile };

/** The account and profile this device last started with: lets a signed in player continue offline. */
function readProfileCache(): { user: SessionUser; profile: PublicProfile } | null {
  try {
    const cached = JSON.parse(localStorage.getItem(PROFILE_CACHE_KEY) ?? "null") as { userId?: string; profile?: PublicProfile; email?: string | null; passwordLogin?: boolean } | null;
    if (typeof cached?.userId !== "string" || !cached.profile) return null;
    return { user: { id: cached.userId, email: cached.email ?? null, passwordLogin: cached.passwordLogin === true, suggestedName: "" }, profile: cached.profile };
  } catch {
    return null;
  }
}

function writeProfileCache(user: SessionUser, profile: PublicProfile) {
  try {
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify({ userId: user.id, email: user.email, passwordLogin: user.passwordLogin, profile }));
  } catch {
    // Only needed to start offline.
  }
}

type AccountSession = { signedIn?: boolean; accountId?: string; email?: string | null; passwordLogin?: boolean; suggestedName?: string };

function sessionUser(body: AccountSession): SessionUser {
  const fromEmail = body.email && !body.passwordLogin ? body.email.split("@")[0] : "";
  return { id: body.accountId!, email: body.passwordLogin ? null : body.email ?? null, passwordLogin: body.passwordLogin === true, suggestedName: cleanDisplayName(body.suggestedName || fromEmail).slice(0, DISPLAY_NAME_MAX) };
}

/** Answers of POST /api/account that mean this login cannot open a game account; it is signed out again. */
const REFUSED_LOGINS = new Set(["ACCOUNT_ALREADY_CLAIMED", "IDENTITY_UNBOUND", "LEGACY_ACCOUNT_MISSING", "AUTH_NOT_CONFIGURED"]);

async function readJson<T>(response: Response) {
  return await response.json().catch(() => ({})) as T & { error?: string; errorCode?: string };
}

export function AccountGate({ children }: { children: ReactNode }) {
  // Without login (local development, tests) the game starts right away without an account. A hosted build without
  // a complete login configuration shows the login screen with a notice instead (fail closed).
  if (!browserAuthMode()) return <LocalPlay>{children}</LocalPlay>;
  return <RequiredAccount>{children}</RequiredAccount>;
}

/** Settles an import or restore that was cut off, under the save lock. Whatever cannot be settled now stays locked and is shown. */
async function settleUnfinishedImport() {
  if (!cloudReplacementUnresolved()) return;
  try { await runCloudWriter(settleFileReplacement); } catch { /* it stays pending */ }
}

/** Play without a login: a cut off import is settled (then the page loads the settled game) or the recovery screen is shown. */
function LocalPlay({ children }: { children: ReactNode }) {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!cloudReplacementUnresolved()) return;
    // The game below already loaded the half replaced save: it never saves on this page, only after the reload.
    suspendLocalPersistence();
    void settleUnfinishedImport().then(() => { if (cloudReplacementUnresolved()) setBlocked(true); else window.location.reload(); });
  }, []);
  if (!blocked) return <>{children}</>;
  return <main className="account-screen"><section className="account-card"><ReplaceUnresolved userId={null} onSignOut={() => undefined} /></section></main>;
}

/** The guest game, or, while a replacement is unsettled in this browser, the neutral screen: a guest never starts on that storage. */
function guestPhase(): Phase {
  return cloudReplacementUnresolved() ? { name: "replace-unresolved", userId: null } : { name: "guest" };
}

function RequiredAccount({ children }: { children: ReactNode }) {
  // The sign in screens follow the chosen language; the game below re-renders with it as well.
  useLocale();
  const [phase, setPhase] = useState<Phase>({ name: "checking" });
  const syncRef = useRef<CloudSync | null>(null);
  const phaseRef = useRef<Phase>(phase);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  const lockedByOtherTab = useRef(false);
  // Signing out was decided: a newer cloud save that still waits for the save lock is not written into the cleared browser any more.
  const signingOut = useRef(false);

  // Another tab of this origin started a replacement that is not settled: this tab shows the neutral screen at once
  // instead of game controls that can no longer save. When the other tab settles it, this tab loads the new state.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== REPLACE_PENDING_KEY && event.key !== REPLACE_EVIDENCE_KEY) return;
      const current = phaseRef.current;
      if (cloudReplacementUnresolved()) {
        if (current.name !== "ready" && current.name !== "guest") return;
        syncRef.current?.stop();
        lockedByOtherTab.current = true;
        setPhase({ name: "replace-unresolved", userId: current.name === "ready" ? current.user.id : null });
      } else if (lockedByOtherTab.current) {
        window.location.reload();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const startGame = useCallback((user: SessionUser, profile: PublicProfile) => {
    // An unverified replacement is never started on top of: no autoload, no save, no upload.
    if (cloudReplacementUnresolved()) { setPhase({ name: "replace-unresolved", userId: user.id }); return; }
    localStorage.setItem(PLAYER_NAME_KEY, profile.displayName);
    syncRef.current?.stop();
    const sync = new CloudSync(user.id, {
      onNewerSave: (cloud) => {
        suspendLocalPersistence();
        // A writer of the save contract: not while another tab saves, and only once its last save is in this tab's storage.
        void runCloudWriter(() => { if (!signingOut.current) applyCloudSave(user.id, cloud); }).then((run) => {
          if (signingOut.current) return;
          // Nothing was replaced: this game keeps saving locally; the sync stays stopped (no upload over the newer cloud save).
          if (run.status === "busy") { resumeLocalPersistence(); reportSyncProblem(CLOUD_BUSY_MESSAGE); return; }
          window.location.reload();
        }, (error) => {
          if (signingOut.current) return;
          // Not verified as restored: saving stays suspended, the sync stays stopped, and the player is told so.
          if (error instanceof CloudApplyError && !error.restored) { reportSyncProblem(REPLACE_UNRESOLVED_MESSAGE); return; }
          // Storage full: the previous game is verified back in place and keeps saving locally. The sync stays stopped,
          // so this older game is never uploaded over the newer cloud save; the next start tries again.
          resumeLocalPersistence();
          reportSyncProblem(STORAGE_FULL_MESSAGE);
        });
      },
    });
    syncRef.current = sync;
    sync.start();
    setPhase({ name: "ready", user, profile });
  }, []);

  const syncAndStart = useCallback(async (user: SessionUser, profile: PublicProfile) => {
    if (cloudReplacementUnresolved()) { setPhase({ name: "replace-unresolved", userId: user.id }); return; }
    setPhase({ name: "checking" });
    let cloud: CloudSaveState;
    try {
      cloud = await fetchCloudSave();
    } catch {
      setPhase({ name: "unreachable", message: "Dein Spielstand konnte nicht geladen werden.", user, offlineProfile: readCloudMeta(user.id) ? profile : null });

      return;
    }
    let next: Phase | null;
    try {
      // Decided and written inside the save lock (docs/save-coordination.md): no other tab saves between the reads and the writes.
      const run = await runCloudWriter((): Phase | null => {
        // Only a save that never belonged to an account may move into this one; another account's save is removed.
        if (holdsOtherAccountSave(user.id)) clearLocalAccountData();
        // A newer version of the game wrote one of the saves: this page leaves both untouched.
        if (isSaveFromNewerVersion(cloud.keys) || isSaveFromNewerVersion(cleanCloudSaveKeys(readLocalSaveKeys()))) return { name: "outdated" };
        // An upload that went through while the page closed is this device's own save, not another device's.
        const own = adoptOwnUpload(readCloudMeta(user.id), cloud);
        if (own) writeCloudMeta(own);
        // Progress a closed tab left in its pending slot is what the game loads next: the decision sees it too.
        const local = withAdoptablePendingGame(readLocalSaveKeys());
        const plan = planInitialSync(readCloudMeta(user.id), cloud, local);
        if (plan === "choose") return { name: "choose-save", user, profile, cloud, local: summarizeSave(cleanCloudSaveKeys(local)), account: summarizeSave(cloud.keys) };
        if (plan === "use-cloud") applyCloudSave(user.id, cloud);
        // The next upload replaces the cloud save on top of its current version.
        else if (plan === "keep-local") writeCloudMeta({ userId: user.id, version: cloud.version, hash: "", played: true });
        else if (!cloud.keys) writeCloudMeta({ userId: user.id, version: cloud.version, hash: "" });
        return null;
      });
      next = run.status === "busy" ? { name: "save-busy", user, profile } : run.value;
    } catch {
      // applyCloudSave put the previous game back and verified it, or left the state marked unresolved; either way
      // nothing starts that could upload it over the cloud save.
      setPhase(cloudReplacementUnresolved() ? { name: "replace-unresolved", userId: user.id } : { name: "storage-full", user, profile });
      return;
    }
    if (next) { setPhase(next); return; }
    startGame(user, profile);
  }, [startGame]);

  const enter = useCallback(async () => {
    setPhase({ name: "checking" });
    await settleUnfinishedImport();
    if (browserAuthMode() !== "neon") {
      setPhase(localStorage.getItem(GUEST_MODE_KEY) === "1" ? guestPhase() : { name: "signed-out", message: LOGIN_MESSAGES["nicht-konfiguriert"] });
      return;
    }
    let body: AccountSession & { error?: string; errorCode?: string };
    try {
      // Verifies the login with Neon Auth and opens its game account (recovering an original account on first use).
      const response = await fetch("/api/account", { method: "POST", headers: { "content-type": "application/json" }, body: "{}", cache: "no-store" });
      body = await readJson<AccountSession>(response);
      if (response.status === 401) {
        setPhase(localStorage.getItem(GUEST_MODE_KEY) === "1" ? guestPhase() : { name: "signed-out" });
        return;
      }
      if (response.status === 410) { setPhase({ name: "deletion", message: body.error ?? "Dein Konto wird gerade gelöscht." }); return; }
      if (body.errorCode && REFUSED_LOGINS.has(body.errorCode)) {
        await signOutOfAuth();
        setPhase({ name: "signed-out", message: body.error });
        return;
      }
      if (!response.ok || !body.accountId) throw new Error(body.error);
    } catch {
      const cached = readProfileCache();
      const offline = cached && readCloudMeta(cached.user.id) ? cached : null;
      setPhase({ name: "unreachable", message: "Keine Verbindung zum Server.", user: offline?.user ?? null, offlineProfile: offline?.profile ?? null });
      return;
    }
    localStorage.removeItem(GUEST_MODE_KEY);
    // Lets the SDK renew the session cookie when Neon Auth renews the session.
    void refreshAuthSession();
    const user = sessionUser(body);
    let profile: PublicProfile | null;
    try {
      const response = await fetch("/api/profile", { cache: "no-store" });
      if (response.status === 401) {
        await signOutOfAuth();
        setPhase({ name: "signed-out", message: "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an." });
        return;
      }
      const profileBody = await readJson<{ profile: PublicProfile | null }>(response);
      if (!response.ok) throw new Error(profileBody.error);
      profile = profileBody.profile;
    } catch {
      const cached = readProfileCache();
      setPhase({ name: "unreachable", message: "Keine Verbindung zum Server.", user, offlineProfile: cached?.user.id === user.id && readCloudMeta(user.id) ? cached.profile : null });
      return;
    }
    if (!profile) {
      setPhase({ name: "profile", user });
      return;
    }
    writeProfileCache(user, profile);
    await syncAndStart(user, profile);
  }, [syncAndStart]);

  useEffect(() => {
    const login = new URLSearchParams(window.location.search).get("login");
    const timer = window.setTimeout(() => {
      void enter().then(() => {
        if (login && LOGIN_MESSAGES[login]) setPhase((current) => current.name === "signed-out" ? { name: "signed-out", message: LOGIN_MESSAGES[login] } : current);
      });
    }, 0);
    if (login) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    // Signing out in another tab (or a revoked session) ends the game here too, checked when the tab comes back.
    const checkSignedIn = () => {
      if (document.visibilityState !== "visible" || !syncRef.current) return;
      void fetch("/api/account", { cache: "no-store" }).then((response) => response.json()).then((state: { signedIn?: boolean | null }) => {
        if (state.signedIn !== false) return;
        syncRef.current?.stop();
        setPhase((current) => current.name === "ready" ? { name: "signed-out", message: "Du wurdest abgemeldet." } : current);
      }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", checkSignedIn);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkSignedIn);
      syncRef.current?.stop();
    };
  }, [enter]);

  const signOut = useCallback(async () => {
    const sync = syncRef.current;
    // An upload that broke off counts as not saved: the player is asked, nothing is cleared behind their back.
    const saved = sync ? await sync.upload().catch(() => false) : true;
    if (!saved && !window.confirm(t("gate.signOutUnsaved"))) return;
    signingOut.current = true;
    sync?.stop();
    suspendLocalPersistence();
    clearLocalAccountData();
    await signOutOfAuth();
    window.location.replace("/");
  }, []);

  const deleteProfile = useCallback(async (confirm: string) => {
    // No upload may run alongside the deletion, or it could store the save again right after.
    const sync = syncRef.current;
    sync?.stop();
    await sync?.settle();
    let response: Response;
    try {
      response = await fetch("/api/profile", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm }) });
    } catch (error) {
      sync?.start();
      throw error;
    }
    const body = await readJson<{ deleted?: boolean; dataDeleted?: boolean; loginDeleted?: boolean }>(response);
    if (!response.ok || !body.dataDeleted) {
      sync?.start();
      throw new Error(body.error ?? "Das Profil konnte nicht gelöscht werden.");
    }
    signingOut.current = true;
    suspendLocalPersistence();
    clearLocalAccountData();
    localStorage.removeItem(PROFILE_CACHE_KEY);
    await signOutOfAuth();
    // The login screen says what happened: everything deleted, or the data deleted and the login still to be removed.
    window.location.replace(body.loginDeleted ? "/?login=geloescht" : "/?login=loeschauftrag");
  }, []);

  // A guest's save stays in this browser. A save another account left behind is not the guest's, so it goes first.
  const playAsGuest = useCallback(() => {
    // A guest never starts on storage that holds an unsettled replacement: it would load, or later overwrite, what belongs to its recovery.
    if (cloudReplacementUnresolved()) { setPhase({ name: "replace-unresolved", userId: null }); return; }
    if (readCloudMetaOwner()) clearLocalAccountData();
    localStorage.setItem(GUEST_MODE_KEY, "1");
    setPhase({ name: "guest" });
  }, []);

  const guestSignIn = useCallback(() => {
    // The running game writes its last state first; signing in then takes it into a new account.
    window.dispatchEvent(new Event(FLUSH_SAVE_EVENT));
    localStorage.removeItem(GUEST_MODE_KEY);
    setPhase({ name: "signed-out", message: "Dein Gast Spielstand kommt in dein Konto. Hat dein Konto schon einen Spielstand, wählst du nach der Anmeldung, welcher weitergespielt wird." });
  }, []);
  const guestContext = useMemo<GuestContextValue>(() => ({ signIn: guestSignIn }), [guestSignIn]);

  const ready = phase.name === "ready" ? phase : null;
  const setProfile = useCallback((profile: PublicProfile) => {
    setPhase((current) => current.name === "ready" ? { ...current, profile } : current);
    if (ready) writeProfileCache(ready.user, profile);
    localStorage.setItem(PLAYER_NAME_KEY, profile.displayName);
  }, [ready]);
  const context = useMemo<AccountContextValue | null>(() => ready ? { userId: ready.user.id, email: ready.user.email, passwordLogin: ready.user.passwordLogin, profile: ready.profile, setProfile, signOut, deleteProfile } : null, [ready, setProfile, signOut, deleteProfile]);

  if (phase.name === "ready") {
    return <AccountContext.Provider value={context}>
      {children}
    </AccountContext.Provider>;
  }
  if (phase.name === "guest") {
    return <GuestContext.Provider value={guestContext}>
      {children}
    </GuestContext.Provider>;
  }

  // The start while the session and the cloud save are checked: a bouncing ball instead of a bare status card. The
  // animation runs on its own (CSS only), so it never waits for the network; the game still appears only after the
  // identity and save check, never earlier.
  if (phase.name === "checking") return <main className="account-screen account-boot" aria-busy="true">
    <div className="account-boot-stage">
      <div className="account-boot-ball-wrap" aria-hidden="true">
        <svg className="account-boot-ball" viewBox="0 0 64 64" width="84" height="84" focusable="false"><circle cx="32" cy="32" r="29" fill="#fff" stroke="#1d1d1f" strokeWidth="2.4" /><g fill="#1d1d1f" stroke="#1d1d1f" strokeWidth="2" strokeLinejoin="round"><polygon points="32 22.5 40.6 28.7 37.3 38.8 26.7 38.8 23.4 28.7" /><polygon points="32 3.4 25.5 8.3 28 15.8 36 15.8 38.5 8.3" /><polygon points="56.3 20.8 58.9 28.8 52.8 34.2 46.6 30.6 48.4 23" /><polygon points="7.7 20.8 15.6 23 17.4 30.6 11.2 34.2 5.1 28.8" /><polygon points="44.5 52.8 38.5 57.6 32 54.3 33.5 47.2 41 46.7" /><polygon points="19.5 52.8 23 46.7 30.5 47.2 32 54.3 25.5 57.6" /></g><g fill="none" stroke="#1d1d1f" strokeWidth="2"><path d="M32 22.5V15.8M40.6 28.7l7.8-5.7M37.3 38.8l3.7 7.9M26.7 38.8l-3.7 7.9M23.4 28.7l-7.8-5.7" /></g></svg>
        <span className="account-boot-shadow" />
      </div>
      <h1 className="account-boot-title">Goal Clicker</h1>
      {/* What the game is, readable before any script runs: the public description of the start page (SEO ticket). */}
      <p className="account-boot-pitch">{t("gate.pitch")}</p>
      <p className="account-boot-status" role="status">{t("gate.checking")}</p>
    </div>
  </main>;

  return <main className="account-screen">
    <section className="account-card">
      <div className="account-brand"><span className="account-brand-ball" aria-hidden="true">⚽</span><div><p className="eyebrow">FOOTBALL IDLE CLUB</p><h1>Goal Clicker</h1></div></div>
      <p className="account-pitch">{t("gate.pitch")}</p>
      <LanguagePicker className="theme-picker language-picker account-language" />
      {phase.name === "signed-out" && <LoginForm message={phase.message} onSignedIn={() => void enter()} onGuest={playAsGuest} />}
      {phase.name === "profile" && <ProfileSetup user={phase.user} onCreated={(profile) => { writeProfileCache(phase.user, profile); void syncAndStart(phase.user, profile); }} onSignOut={() => void signOut()} />}
      {phase.name === "deletion" && <FinishDeletion message={phase.message} />}
      {phase.name === "outdated" && <>
        <h2>{t("gate.newVersion")}</h2>
        <p role="alert">{localizeText(NEWER_VERSION_MESSAGE)}</p>
        <div className="account-actions">
          <button type="button" className="mode-primary" onClick={() => window.location.reload()}>{t("gate.reload")}</button>
        </div>
      </>}
      {phase.name === "storage-full" && <>
        <h2>{t("gate.storageFull")}</h2>
        <p role="alert">{localizeText(STORAGE_FULL_MESSAGE)} {t("gate.storageFullText")}</p>
        <div className="account-actions">
          <button type="button" className="mode-primary" onClick={() => void syncAndStart(phase.user, phase.profile)}>{t("gate.retry")}</button>
          <button type="button" className="mode-secondary" onClick={() => exportCurrentSave(undefined)}>{t("gate.exportSave")}</button>
        </div>
      </>}
      {phase.name === "save-busy" && <>
        <h2>{t("gate.saveBusy")}</h2>
        <p role="alert">{t("gate.saveBusyText")}</p>
        <div className="account-actions">
          <button type="button" className="mode-primary" onClick={() => void syncAndStart(phase.user, phase.profile)}>{t("gate.retry")}</button>
        </div>
      </>}
      {phase.name === "replace-unresolved" && <ReplaceUnresolved userId={phase.userId} onSignOut={() => void signOut()} />}
      {phase.name === "choose-save" && <ChooseSave phase={phase} onAccount={() => void (async () => { exportCurrentSave(undefined); let run: Awaited<ReturnType<typeof runCloudWriter>>; try { run = await runCloudWriter(() => applyCloudSave(phase.user.id, phase.cloud)); } catch { setPhase(cloudReplacementUnresolved() ? { name: "replace-unresolved", userId: phase.user.id } : { name: "storage-full", user: phase.user, profile: phase.profile }); return; } if (run.status === "busy") { setPhase({ name: "save-busy", user: phase.user, profile: phase.profile }); return; } startGame(phase.user, phase.profile); })()} onGuest={() => { writeCloudMeta({ userId: phase.user.id, version: phase.cloud.version, hash: "", played: true }); startGame(phase.user, phase.profile); }} />}
      {phase.name === "unreachable" && <>
        <h2>{t("gate.noConnection")}</h2>
        <p>{localizeText(phase.message)} {t("gate.checkInternet")}{phase.offlineProfile ? ` ${t("gate.offlineHint")}` : ""}</p>
        <div className="account-actions">
          <button type="button" className="mode-primary" onClick={() => void enter()}>{t("gate.retry")}</button>
          {phase.user && phase.offlineProfile && <button type="button" className="mode-secondary" onClick={() => startGame(phase.user!, phase.offlineProfile!)}>{t("gate.playOffline")}</button>}
        </div>
      </>}
    </section>
  </main>;
}

const describeSave = (summary: SaveSummary | null) => summary ? t("gate.saveSummary", { goals: Math.floor(summary.totalGoals), seasons: summary.seasons, stars: summary.stars }) : t("gate.noSave");

/** A guest signs in to an account that already has a save: which one continues. Nothing is replaced silently. */
function ChooseSave({ phase, onAccount, onGuest }: { phase: { local: SaveSummary | null; account: SaveSummary | null }; onAccount: () => void; onGuest: () => void }) {
  return <>
    <h2>{t("gate.whichSave")}</h2>
    <p>{t("gate.whichSaveText")}</p>
    <p><strong>{t("gate.accountLabel")}</strong> {describeSave(phase.account)}<br /><strong>{t("gate.guestLabel")}</strong> {describeSave(phase.local)}</p>
    <p className="account-hint">{t("gate.whichSaveHint")}</p>
    <div className="account-actions">
      <button type="button" className="mode-primary" onClick={onAccount}>{t("gate.loadAccountSave")}</button>
      <button type="button" className="mode-secondary" onClick={onGuest}>{t("gate.keepGuestSave")}</button>
      <button type="button" className="mode-secondary quiet" onClick={() => exportCurrentSave(undefined)}>{t("gate.exportGuestSave")}</button>
    </div>
  </>;
}

/** The live "free or taken" check while a username is typed. */
function useUsernameCheck(username: string) {
  const [availability, setAvailability] = useState<{ name: string; available: boolean; error?: string } | null>(null);
  const trimmed = username.trim();
  const localProblem = trimmed ? usernameError(trimmed) : null;

  useEffect(() => {
    if (!trimmed || localProblem) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void fetch(`/api/profile/username?name=${encodeURIComponent(trimmed)}`, { cache: "no-store" })
        .then((response) => readJson<{ available?: boolean }>(response))
        .then((body) => { if (active) setAvailability({ name: trimmed, available: Boolean(body.available), error: body.error }); })
        .catch(() => undefined);
    }, 350);
    return () => { active = false; window.clearTimeout(timer); };
  }, [trimmed, localProblem]);

  const checked = availability?.name === trimmed ? availability : null;
  const message = localProblem ?? (checked ? (checked.available ? t("gate.usernameFree") : localizeText(checked.error) || t("account.usernameTaken")) : "");
  const tone = localProblem || checked?.available === false ? " bad" : checked?.available ? " good" : "";
  return { trimmed, message, tone, blocked: Boolean(localProblem) || checked?.available === false };
}

function UsernameHint({ check }: { check: ReturnType<typeof useUsernameCheck> }) {
  return <small className={`account-hint${check.tone}`}>{check.message || t("gate.usernameRules")}</small>;
}

/** A login whose account was deleted: the data is gone, the login is locked until the owner removes it. */
function FinishDeletion({ message }: { message: string }) {
  return <>
    <h2>{t("gate.accountDeleted")}</h2>
    <p>{localizeText(message)}</p>
    <div className="account-actions">
      <button type="button" className="mode-primary" onClick={() => { clearLocalAccountData(); localStorage.removeItem(PROFILE_CACHE_KEY); void signOutOfAuth().then(() => window.location.replace("/")); }}>{t("gate.signOut")}</button>
    </div>
  </>;
}

/**
 * A password field with an eye button on its right: masked by default, one tap shows the characters of this field only,
 * another hides them again. The state is local to the field (a new form starts masked), is never stored and does not
 * touch the value, the focus or the cursor position. The button is no submit button and keeps password managers working.
 */
export function PasswordInput({ fieldName, labelId, value, onChange, autoComplete, minLength }: { fieldName: string; /** The id of the visible label text: the field is named by it alone, not by the eye button inside the same label. */ labelId?: string; value: string; onChange: (next: string) => void; autoComplete: string; minLength?: number }) {
  const [shown, setShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const caretRef = useRef<[number, number] | null>(null);
  useEffect(() => {
    const input = inputRef.current, caret = caretRef.current;
    caretRef.current = null;
    if (!input || !caret) return;
    // The browser resets the selection when the field type changes; put it back after that has happened.
    const restore = () => { input.focus(); try { input.setSelectionRange(caret[0], caret[1]); } catch { /* not supported for this input type */ } };
    restore();
    const frame = window.requestAnimationFrame(restore);
    return () => window.cancelAnimationFrame(frame);
  }, [shown]);
  return <span className="account-password">
    <input ref={inputRef} className="mode-input" type={shown ? "text" : "password"} aria-labelledby={labelId} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false} minLength={minLength} maxLength={PASSWORD_MAX} required value={value} onChange={(event) => onChange(event.target.value)} />
    <button type="button" className="account-password-toggle" aria-label={t(shown ? "gate.hidePassword" : "gate.showPassword", { field: fieldName })} aria-pressed={shown}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => { const input = inputRef.current; caretRef.current = [input?.selectionStart ?? value.length, input?.selectionEnd ?? value.length]; setShown((current) => !current); }}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{shown && <path d="M4 4l16 16" />}
      </svg>
    </button>
  </span>;
}

function LoginForm({ message, onSignedIn, onGuest }: { message?: string; onSignedIn: () => void; onGuest: () => void }) {
  useLocale();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [passwordRepeat, setPasswordRepeat] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const check = useUsernameCheck(mode === "register" ? username : "");
  const passwordLabelId = useId(), repeatLabelId = useId();

  function switchMode(next: "login" | "register") {
    setMode(next);
    setError("");
    setPassword("");
    setPasswordRepeat("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (mode === "register") {
      const problem = usernameError(username) ?? displayNameError(displayName) ?? passwordError(password) ?? (password !== passwordRepeat ? t("panel.passwordsDiffer") : null);
      if (problem) { setError(problem); return; }
    }
    setBusy(true);
    setError("");
    try {
      if (mode === "login") await signInWithUsername(username.trim(), password);
      else await registerWithUsername(username.trim(), displayName, password);
      onSignedIn();
    } catch (failure) {
      setError(authErrorMessage(failure));
      setBusy(false);
    }
  }

  return <>
    <h2>{mode === "login" ? t("gate.signIn") : t("gate.createAccount")}</h2>
    <p>{t("gate.intro")}</p>
    {message && <p className="account-notice" role="status">{localizeText(message)}</p>}
    <button type="button" className="account-google" disabled={busy} onClick={() => void signInWithGoogle(window.location.pathname).catch((failure: unknown) => setError(authErrorMessage(failure)))}><span aria-hidden="true">G</span>{t("gate.google")}</button>
    <div className="account-divider"><span>{t("gate.orUsername")}</span></div>
    <div className="account-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => switchMode("login")}>{t("gate.signIn")}</button>
      <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "active" : ""} onClick={() => switchMode("register")}>{t("gate.createAccount")}</button>
    </div>
    <form className="account-form" onSubmit={(event) => void submit(event)}>
      <label className="account-field"><span>{t("gate.username")}</span><input className="mode-input" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={USERNAME_MAX} required value={username} onChange={(event) => setUsername(event.target.value)} /></label>
      {mode === "register" && <UsernameHint check={check} />}
      {mode === "register" && <><label className="account-field"><span>{t("gate.displayName")}</span><input className="mode-input" autoComplete="nickname" maxLength={DISPLAY_NAME_MAX} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
        <small className="account-hint">{t("gate.displayNameHint")}</small></>}
      <label className="account-field"><span id={passwordLabelId}>{mode === "register" ? t("gate.passwordMin", { min: PASSWORD_MIN }) : t("gate.password")}</span><PasswordInput key={`password-${mode}`} fieldName={t("gate.password")} labelId={passwordLabelId} autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "login" ? undefined : PASSWORD_MIN} value={password} onChange={setPassword} /></label>
      {mode !== "login" && <label className="account-field"><span id={repeatLabelId}>{t("gate.passwordRepeat")}</span><PasswordInput fieldName={t("gate.passwordRepeat")} labelId={repeatLabelId} autoComplete="new-password" value={passwordRepeat} onChange={setPasswordRepeat} /></label>}
      {mode === "register" && <small className="account-hint">{t("gate.passwordNote")}</small>}
      <button type="submit" className="mode-primary" disabled={busy || (mode === "register" && check.blocked)}>{mode === "login" ? t("gate.signIn") : t("gate.createAccount")}</button>
    </form>
    {error && <p className="account-error" role="alert">{localizeText(error)}</p>}
    <div className="account-guest">
      <button type="button" className="mode-secondary quiet" disabled={busy} onClick={onGuest}>{t("gate.guest")}</button>
      <small className="account-hint">{t("gate.guestHint")}</small>
    </div>
  </>;
}

function ProfileSetup({ user, onCreated, onSignOut }: { user: SessionUser; onCreated: (profile: PublicProfile) => void; onSignOut: () => void }) {
  useLocale();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState(user.suggestedName);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const check = useUsernameCheck(username);
  const trimmed = check.trimmed;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const problem = usernameError(trimmed) ?? displayNameError(displayName);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/profile", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: trimmed, displayName }) });
      const body = await readJson<{ profile?: PublicProfile }>(response);
      if (response.ok && body.profile) onCreated(body.profile);
      else setError(localizeText(body.error) || t("gate.profileCreateFailed"));
    } catch {
      setError(t("auth.noConnection"));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h2>{t("gate.yourProfile")}</h2>
    <p>{t("gate.signedInAs", { email: user.email ?? t("gate.newAccount") })}</p>
    <form className="account-form" onSubmit={(event) => void submit(event)}>
      <label className="account-field"><span>{t("gate.username")}</span><input className="mode-input" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={USERNAME_MAX} required value={username} onChange={(event) => setUsername(event.target.value)} /></label>
      <UsernameHint check={check} />
      <label className="account-field"><span>{t("gate.displayName")}</span><input className="mode-input" autoComplete="nickname" maxLength={DISPLAY_NAME_MAX} required value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
      <small className="account-hint">{t("gate.displayNameHint")}</small>
      <button type="submit" className="mode-primary" disabled={busy || check.blocked}>{t("gate.createProfile")}</button>
      <button type="button" className="mode-secondary quiet" onClick={onSignOut}>{t("gate.signOut")}</button>
    </form>
    {error && <p className="account-error" role="alert">{localizeText(error)}</p>}
  </>;
}

/**
 * A replacement of the local save was not settled. Only its custodian (the account the previous save belonged to)
 * sees the recovery choices; everyone else, a guest included, gets a neutral screen that says nothing about whose
 * save or what it holds. The old save is only ever offered from the validated recovery record, never from what is
 * in the storage now.
 */
function ReplaceUnresolved({ userId, onSignOut }: { userId: string | null; onSignOut: () => void }) {
  // One read: the custody, the previous save and the restore choice all come from the same record.
  const { custody, previous, canRestore } = replacementView(userId);
  if (custody !== "custodian") {
    return <>
      <h2>{t("gate.replaceBlocked")}</h2>
      <p role="alert">{t("gate.replaceBlockedText")}</p>
      <div className="account-actions">
        {userId !== null
          ? <button type="button" className="mode-primary" onClick={onSignOut}>{t("gate.signOut")}</button>
          : <button type="button" className="mode-primary" onClick={() => { try { localStorage.removeItem(GUEST_MODE_KEY); } catch { /* the guest flag only */ } window.location.reload(); }}>{t("gate.replaceBlockedLogin")}</button>}
      </div>
    </>;
  }
  return <>
    <h2>{t("gate.replaceUnresolved")}</h2>
    <p role="alert">{localizeText(REPLACE_UNRESOLVED_MESSAGE)} {!previous ? t("gate.replaceNoCopy") : canRestore ? t("gate.replaceUnresolvedText") : t("gate.replaceNewerText")}</p>
    <div className="account-actions">
      {previous && <button type="button" className="mode-primary" onClick={() => { if (!downloadSaveFile(previous)) window.alert(t("saveFile.failed")); }}>{t("gate.exportSave")}</button>}
      {canRestore && <button type="button" className="mode-secondary" onClick={() => void runCloudWriter(() => recoverReplacement(userId)).then((run) => run.status === "ran" && run.value, () => false).then((restored) => { if (restored) window.location.reload(); else window.alert(t("gate.replaceRestoreFailed")); })}>{t("gate.replaceRestore")}</button>}
      {userId !== null && <button type="button" className="mode-secondary" onClick={onSignOut}>{t("gate.signOut")}</button>}
    </div>
  </>;
}
