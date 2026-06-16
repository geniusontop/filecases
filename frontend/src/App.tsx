import {
  CheckCircle2,
  Clock3,
  Download,
  FilePlus2,
  FileText,
  LogOut,
  MessageSquare,
  Paperclip,
  KeyRound,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";

import { ApiError, api } from "./api";
import type { CaseFile, CasePayload, DashboardSummary, Route, User, UserRole } from "./types";

const roleLabels: Record<UserRole, string> = {
  normal_user: "Normal User",
  recommending_authority: "Recommending Authority",
  approving_authority: "Approving Authority",
  admin: "Admin",
};

const statusLabels: Record<CaseFile["status"], string> = {
  draft: "Draft",
  in_review: "In Review",
  returned: "Returned",
  approved: "Approved",
  closed: "Closed",
};

function movementRoutes(caseFile: CaseFile) {
  const seenIds = new Set<number>();
  const normalized: Route[] = [];
  const sortedRoutes = [...caseFile.routes].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  );

  for (const route of sortedRoutes) {
    if (seenIds.has(route.id)) continue;
    seenIds.add(route.id);

    if (route.action === "approved" && normalized.some((previous) => previous.action === "approved")) {
      continue;
    }

    const createdAt = new Date(route.created_at).getTime();
    const isRapidDuplicate = normalized.some((previous) => {
      const previousAt = new Date(previous.created_at).getTime();
      return (
        Math.abs(createdAt - previousAt) <= 10_000 &&
        previous.action === route.action &&
        previous.from_user?.id === route.from_user?.id &&
        previous.to_user.id === route.to_user.id &&
        previous.target_role === route.target_role &&
        (previous.notes ?? "") === (route.notes ?? "")
      );
    });

    if (!isRapidDuplicate) normalized.push(route);
  }

  return normalized;
}

function isReturnedWithApproval(caseFile: CaseFile) {
  const routes = movementRoutes(caseFile);
  return (
    caseFile.current_holder.id === caseFile.initiator.id &&
    hasApprovalRecord(caseFile) &&
    routes.some(
      (route) => route.action === "returned" && route.to_user.id === caseFile.initiator.id,
    )
  );
}

function caseStatusLabel(caseFile: CaseFile) {
  if (isReturnedWithApproval(caseFile)) return "Returned With Approval";
  if (isApprovalPendingRelease(caseFile)) return "Pending Forward/Return";
  return statusLabels[caseFile.status];
}

function caseStatusClass(caseFile: CaseFile) {
  if (isApprovalPendingRelease(caseFile)) return "pending-dispatch";
  return isReturnedWithApproval(caseFile) ? "returned-with-approval" : caseFile.status;
}

function hasRecommendation(caseFile: CaseFile) {
  return movementRoutes(caseFile).some(
    (route) =>
      route.action === "forwarded" &&
      route.from_user?.role === "recommending_authority",
  );
}

function approvalRoute(caseFile: CaseFile) {
  return movementRoutes(caseFile).find((route) => route.action === "approved") ?? null;
}

function hasApprovalRecord(caseFile: CaseFile) {
  return (
    caseFile.status === "approved" ||
    approvalRoute(caseFile) !== null
  );
}

function isApprovalPendingRelease(caseFile: CaseFile) {
  const approvedRoute = approvalRoute(caseFile);
  if (!approvedRoute) return false;
  const approvedAt = new Date(approvedRoute.created_at).getTime();
  const hasLaterForwardOrReturn = movementRoutes(caseFile).some((route) => {
    if (!["forwarded", "returned"].includes(route.action)) return false;
    return new Date(route.created_at).getTime() > approvedAt;
  });

  return !hasLaterForwardOrReturn && caseFile.current_holder.id === approvedRoute.to_user.id;
}

function hasApprovalComplete(caseFile: CaseFile) {
  return hasApprovalRecord(caseFile) && !isApprovalPendingRelease(caseFile);
}

function needsMyAction(caseFile: CaseFile, user: User) {
  return (
    caseFile.current_holder.id === user.id &&
    caseFile.status !== "closed" &&
    (caseFile.status !== "approved" || isApprovalPendingRelease(caseFile))
  );
}

function isAwaitingRecommendation(caseFile: CaseFile) {
  return (
    caseFile.current_holder.role === "recommending_authority" &&
    !hasRecommendation(caseFile) &&
    !hasApprovalRecord(caseFile)
  );
}

function isAwaitingApproval(caseFile: CaseFile) {
  return caseFile.current_holder.role === "approving_authority" && !hasApprovalComplete(caseFile);
}

function isRecommendedOnly(caseFile: CaseFile) {
  return hasRecommendation(caseFile) && !hasApprovalRecord(caseFile);
}

function workflowStateText(caseFile: CaseFile) {
  if (isReturnedWithApproval(caseFile)) return "Returned with approval";
  if (isApprovalPendingRelease(caseFile)) return "Pending forward/return after approval";
  if (hasApprovalComplete(caseFile)) return "Approved";
  if (isAwaitingRecommendation(caseFile)) return "Pending recommendation";
  if (isAwaitingApproval(caseFile)) {
    return hasRecommendation(caseFile)
      ? "Pending approval after recommendation"
      : "Pending approval without recommendation";
  }
  if (hasRecommendation(caseFile)) return "Recommended";
  return statusLabels[caseFile.status];
}

const workflowRoles: UserRole[] = [
  "normal_user",
  "recommending_authority",
  "approving_authority",
];

type QueueKey =
  | "all"
  | "action"
  | "recommendation"
  | "recommended"
  | "approval"
  | "approved";

const queueTitles: Record<QueueKey, string> = {
  all: "All Files",
  action: "Needs My Action",
  recommendation: "Awaiting Recommendation",
  recommended: "Recommended",
  approval: "Awaiting Approval",
  approved: "Approved",
};

function casesForQueue(cases: CaseFile[], queue: QueueKey, user: User) {
  if (queue !== "all") {
    return cases.filter((caseFile) => primaryQueueKey(caseFile, user) === queue);
  }

  return cases;
}

function primaryQueueKey(caseFile: CaseFile, user: User): QueueKey | null {
  if (needsMyAction(caseFile, user)) return "action";
  if (isAwaitingRecommendation(caseFile)) return "recommendation";
  if (isAwaitingApproval(caseFile)) return "approval";
  if (isRecommendedOnly(caseFile)) return "recommended";
  if (hasApprovalComplete(caseFile)) return "approved";
  return null;
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function blankCase(user?: User): CasePayload {
  return {
    title: "",
    department_description: user ? `${user.department} / ${user.office_lab}` : "",
    document_date: today(),
    subject: "",
    body: "",
  };
}

function displayError(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("en", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function userMovementLabel(user: User | null) {
  if (!user) return "System";
  return `${user.full_name}, ${user.designation} (${roleLabels[user.role]})`;
}

function paragraphs(body: string) {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((part) => part.trim().replace(/\n/g, " "))
    .filter(Boolean);
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("filecases_token"));
  const [user, setUser] = useState<User | null>(null);
  const [loadingUser, setLoadingUser] = useState(Boolean(token));

  useEffect(() => {
    if (!token) {
      setLoadingUser(false);
      return;
    }
    api
      .me(token)
      .then(setUser)
      .catch(() => {
        localStorage.removeItem("filecases_token");
        setToken(null);
        setUser(null);
      })
      .finally(() => setLoadingUser(false));
  }, [token]);

  function handleLogin(nextToken: string, nextUser: User) {
    localStorage.setItem("filecases_token", nextToken);
    setToken(nextToken);
    setUser(nextUser);
  }

  function logout() {
    localStorage.removeItem("filecases_token");
    setToken(null);
    setUser(null);
  }

  if (loadingUser) {
    return <FullPageMessage icon={<RefreshCw />} title="Loading FileCases" />;
  }

  if (!token || !user) {
    return <AuthScreen onLogin={handleLogin} />;
  }

  return <Workspace token={token} user={user} onLogout={logout} />;
}

function FullPageMessage({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <main className="full-page">
      <div className="brand-mark">{icon}</div>
      <h1>{title}</h1>
    </main>
  );
}

function AuthScreen({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginForm, setLoginForm] = useState({ email: "", password: "" });
  const [signupForm, setSignupForm] = useState({
    email: "",
    password: "",
    full_name: "",
    designation: "",
    department: "",
    office_lab: "",
    contact_office: "",
    role: "normal_user" as UserRole,
  });

  async function submitLogin(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const result = await api.login(loginForm);
      onLogin(result.access_token, result.user);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitSignup(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await api.signup(signupForm);
      setNotice("Signup submitted. An administrator can approve the account.");
      setMode("login");
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-hero">
        <div className="brand-row">
          <div className="brand-mark">
            <FileText />
          </div>
          <span>FileCases</span>
        </div>
        <h1>Case Management System</h1>
        <p>
          Draft numbered case documents, route files for recommendation or approval,
          attach annexures, and print complete case packets.
        </p>
      </section>

      <section className="auth-panel">
        <div className="segmented">
          <button
            className={mode === "login" ? "active" : ""}
            onClick={() => setMode("login")}
            type="button"
          >
            Login
          </button>
          <button
            className={mode === "signup" ? "active" : ""}
            onClick={() => setMode("signup")}
            type="button"
          >
            Sign Up
          </button>
        </div>

        {error && <div className="alert danger">{error}</div>}
        {notice && <div className="alert success">{notice}</div>}

        {mode === "login" ? (
          <form onSubmit={submitLogin} className="form-grid">
            <label>
              Email
              <input
                type="email"
                required
                value={loginForm.email}
                onChange={(event) =>
                  setLoginForm({ ...loginForm, email: event.target.value })
                }
              />
            </label>
            <label>
              Password
              <input
                type="password"
                required
                value={loginForm.password}
                onChange={(event) =>
                  setLoginForm({ ...loginForm, password: event.target.value })
                }
              />
            </label>
            <button className="primary" disabled={busy} type="submit">
              <ShieldCheck />
              Login
            </button>
          </form>
        ) : (
          <form onSubmit={submitSignup} className="form-grid two-col">
            <label>
              Full Name
              <input
                required
                value={signupForm.full_name}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, full_name: event.target.value })
                }
              />
            </label>
            <label>
              Email
              <input
                type="email"
                required
                value={signupForm.email}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, email: event.target.value })
                }
              />
            </label>
            <label>
              Password
              <input
                type="password"
                minLength={8}
                required
                value={signupForm.password}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, password: event.target.value })
                }
              />
            </label>
            <label>
              Requested Role
              <select
                value={signupForm.role}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, role: event.target.value as UserRole })
                }
              >
                {workflowRoles.map((role) => (
                  <option key={role} value={role}>
                    {roleLabels[role]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Designation
              <input
                required
                value={signupForm.designation}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, designation: event.target.value })
                }
              />
            </label>
            <label>
              Department / Dte
              <input
                required
                value={signupForm.department}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, department: event.target.value })
                }
              />
            </label>
            <label>
              Division / Lab / Office
              <input
                required
                value={signupForm.office_lab}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, office_lab: event.target.value })
                }
              />
            </label>
            <label>
              Office Contact
              <input
                value={signupForm.contact_office}
                onChange={(event) =>
                  setSignupForm({ ...signupForm, contact_office: event.target.value })
                }
              />
            </label>
            <button className="primary wide" disabled={busy} type="submit">
              <Users />
              Submit Signup
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

function Workspace({
  token,
  user,
  onLogout,
}: {
  token: string;
  user: User;
  onLogout: () => void;
}) {
  const [view, setView] = useState<"cases" | "new" | "edit" | "admin" | "account">("cases");
  const [cases, setCases] = useState<CaseFile[]>([]);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [activeQueue, setActiveQueue] = useState<QueueKey>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const filteredCases = useMemo(
    () => casesForQueue(cases, activeQueue, user),
    [activeQueue, cases, user],
  );
  const selectedCase = useMemo(
    () => filteredCases.find((item) => item.id === selectedId) ?? filteredCases[0] ?? null,
    [filteredCases, selectedId],
  );

  const loadAll = useCallback(async () => {
    setError("");
    try {
      const [caseList, dashboard] = await Promise.all([
        api.cases(token),
        api.dashboard(token),
      ]);
      setCases(caseList);
      setSummary(dashboard);
      setSelectedId((current) => current ?? caseList[0]?.id ?? null);
    } catch (err) {
      setError(displayError(err));
    }
  }, [token]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function refreshCase(caseId: number) {
    const latest = await api.case(token, caseId);
    setCases((items) => {
      const exists = items.some((item) => item.id === latest.id);
      return exists
        ? items.map((item) => (item.id === latest.id ? latest : item))
        : [latest, ...items];
    });
    setSelectedId(latest.id);
    return latest;
  }

  async function saveCase(payload: CasePayload) {
    setBusy(true);
    setError("");
    try {
      const saved =
        view === "edit" && selectedCase
          ? await api.updateCase(token, selectedCase.id, payload)
          : await api.createCase(token, payload);
      await loadAll();
      setSelectedId(saved.id);
      setView("cases");
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteCaseFile(caseFile: CaseFile) {
    setError("");
    try {
      await api.deleteCase(token, caseFile.id);
      const [caseList, dashboard] = await Promise.all([
        api.cases(token),
        api.dashboard(token),
      ]);
      setCases(caseList);
      setSummary(dashboard);
      setSelectedId((current) =>
        current === caseFile.id ? caseList[0]?.id ?? null : current,
      );
      setView("cases");
    } catch (err) {
      setError(displayError(err));
      throw err;
    }
  }

  function openNew() {
    setView("new");
  }

  function openEdit(caseFile: CaseFile) {
    setSelectedId(caseFile.id);
    setView("edit");
  }

  function chooseQueue(queue: QueueKey) {
    const queueCases = casesForQueue(cases, queue, user);
    setActiveQueue(queue);
    setSelectedId(queueCases[0]?.id ?? null);
    setView("cases");
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-row">
          <div className="brand-mark">
            <FileText />
          </div>
          <span>FileCases</span>
        </div>
        <nav>
          <button
            className={view === "cases" ? "nav-active" : ""}
            onClick={() => setView("cases")}
            type="button"
          >
            <FileText />
            Cases
          </button>
          <button
            className={view === "new" ? "nav-active" : ""}
            onClick={openNew}
            type="button"
          >
            <FilePlus2 />
            New Case
          </button>
          {user.role === "admin" && (
            <button
              className={view === "admin" ? "nav-active" : ""}
              onClick={() => setView("admin")}
              type="button"
            >
              <ShieldCheck />
              Admin
            </button>
          )}
          <button
            className={view === "account" ? "nav-active" : ""}
            onClick={() => setView("account")}
            type="button"
          >
            <KeyRound />
            Account
          </button>
        </nav>
        <div className="user-chip">
          <strong>{user.full_name}</strong>
          <span>{roleLabels[user.role]}</span>
        </div>
        <button className="ghost" onClick={onLogout} type="button">
          <LogOut />
          Logout
        </button>
      </aside>

      <main className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">{user.department}</p>
            <h1>
              {view === "admin"
                ? "Admin Console"
                : view === "account"
                  ? "Account Settings"
                  : "Case Files"}
            </h1>
          </div>
          <button className="icon-button" onClick={loadAll} title="Refresh" type="button">
            <RefreshCw />
          </button>
        </header>

        {summary && user.role === "admin" && (
          <section className="metric-row">
            <Metric label="Pending Users" value={summary.pending_users} icon={<Users />} />
          </section>
        )}

        {error && <div className="alert danger">{error}</div>}

        {view === "new" && (
          <CaseForm
            busy={busy}
            currentUser={user}
            initial={blankCase(user)}
            onCancel={() => setView("cases")}
            onSave={saveCase}
          />
        )}

        {view === "edit" && selectedCase && (
          <CaseForm
            busy={busy}
            currentUser={user}
            caseFile={selectedCase}
            initial={{
              title: selectedCase.title,
              department_description: selectedCase.department_description,
              document_date: selectedCase.document_date,
              subject: selectedCase.subject,
              body: selectedCase.body,
            }}
            onCancel={() => setView("cases")}
            onSave={saveCase}
          />
        )}

        {view === "admin" && user.role === "admin" && (
          <AdminPanel token={token} onChanged={loadAll} />
        )}

        {view === "account" && <AccountPanel token={token} user={user} />}

        {view === "cases" && (
          <>
            <CaseWorkboard
              cases={cases}
              activeQueue={activeQueue}
              user={user}
              onSelectQueue={chooseQueue}
            />
            <section className="case-layout">
              <CaseList
                cases={filteredCases}
                title={queueTitles[activeQueue]}
                selectedId={selectedCase?.id ?? null}
                onSelect={(caseFile) => {
                  setSelectedId(caseFile.id);
                  setView("cases");
                }}
                onNew={openNew}
              />
              {selectedCase ? (
                <CaseDetail
                  token={token}
                  user={user}
                caseFile={selectedCase}
                onEdit={openEdit}
                onDelete={deleteCaseFile}
                onRefresh={refreshCase}
              />
              ) : (
                <QueueEmpty
                  activeQueue={activeQueue}
                  hasAnyCases={cases.length > 0}
                  onClear={() => chooseQueue("all")}
                  onNew={openNew}
                />
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function Metric({ label, value, icon }: { label: string; value: number; icon: ReactNode }) {
  return (
    <div className="metric">
      <div className="metric-icon">{icon}</div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function CaseWorkboard({
  cases,
  activeQueue,
  user,
  onSelectQueue,
}: {
  cases: CaseFile[];
  activeQueue: QueueKey;
  user: User;
  onSelectQueue: (queue: QueueKey) => void;
}) {
  const queues = [
    {
      key: "all" as QueueKey,
      title: queueTitles.all,
      hint: "Complete file register",
      cases: casesForQueue(cases, "all", user),
      tone: "neutral",
    },
    {
      key: "action" as QueueKey,
      title: "Needs My Action",
      hint:
        user.role === "approving_authority"
          ? "Files waiting for your approval"
          : user.role === "recommending_authority"
            ? "Files waiting for your recommendation"
            : "Files currently with you",
      cases: casesForQueue(cases, "action", user),
      tone: "urgent",
    },
    {
      key: "recommendation" as QueueKey,
      title: "Awaiting Recommendation",
      hint: "Pending cases not yet recommended",
      cases: casesForQueue(cases, "recommendation", user),
      tone: "warning",
    },
    {
      key: "recommended" as QueueKey,
      title: "Recommended",
      hint: "Recommendation recorded, not yet approved",
      cases: casesForQueue(cases, "recommended", user),
      tone: "info",
    },
    {
      key: "approval" as QueueKey,
      title: "Awaiting Approval",
      hint: "Pending cases not yet approved",
      cases: casesForQueue(cases, "approval", user),
      tone: "warning",
    },
    {
      key: "approved" as QueueKey,
      title: "Approved",
      hint: "Forwarded or returned after approval",
      cases: casesForQueue(cases, "approved", user),
      tone: "success",
    },
  ];

  return (
    <section className="workboard">
      {queues.map((queue) => (
        <button
          className={`queue-card ${queue.tone} ${activeQueue === queue.key ? "selected" : ""}`}
          key={queue.key}
          onClick={() => onSelectQueue(queue.key)}
          type="button"
        >
          <header>
            <div>
              <h2>{queue.title}</h2>
              <p>{queue.hint}</p>
            </div>
            <strong>{queue.cases.length}</strong>
          </header>
          <span>{queue.cases.length === 1 ? "case" : "cases"}</span>
        </button>
      ))}
    </section>
  );
}

function CaseList({
  cases,
  title,
  selectedId,
  onSelect,
  onNew,
}: {
  cases: CaseFile[];
  title: string;
  selectedId: number | null;
  onSelect: (caseFile: CaseFile) => void;
  onNew: () => void;
}) {
  return (
    <aside className="case-list">
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          <p className="list-count">{cases.length} {cases.length === 1 ? "case" : "cases"}</p>
        </div>
        <button className="icon-button" onClick={onNew} title="New case" type="button">
          <FilePlus2 />
        </button>
      </div>
      {cases.length === 0 ? (
        <p className="muted">No cases yet.</p>
      ) : (
        cases.map((caseFile) => (
          <button
            className={`case-row ${selectedId === caseFile.id ? "selected" : ""}`}
            key={caseFile.id}
            onClick={() => onSelect(caseFile)}
            type="button"
          >
            <span className={`status-dot ${caseStatusClass(caseFile)}`} />
            <strong>{caseFile.reference_no}</strong>
            <span>{caseFile.subject}</span>
            <small>
              {workflowStateText(caseFile)} - {caseFile.current_holder.full_name}
            </small>
          </button>
        ))
      )}
    </aside>
  );
}

function QueueEmpty({
  activeQueue,
  hasAnyCases,
  onClear,
  onNew,
}: {
  activeQueue: QueueKey;
  hasAnyCases: boolean;
  onClear: () => void;
  onNew: () => void;
}) {
  if (!hasAnyCases) return <EmptyState onNew={onNew} />;

  return (
    <section className="empty-state">
      <FileText />
      <h2>No cases in {queueTitles[activeQueue]}</h2>
      <button className="secondary" onClick={onClear} type="button">
        <FileText />
        Show All Files
      </button>
    </section>
  );
}

function EmptyState({ onNew }: { onNew: () => void }) {
  return (
    <section className="empty-state">
      <FilePlus2 />
      <h2>Create the first case</h2>
      <button className="primary" onClick={onNew} type="button">
        <FilePlus2 />
        New Case
      </button>
    </section>
  );
}

function CaseForm({
  initial,
  caseFile,
  currentUser,
  busy,
  onSave,
  onCancel,
}: {
  initial: CasePayload;
  caseFile?: CaseFile;
  currentUser: User;
  busy: boolean;
  onSave: (payload: CasePayload) => Promise<void>;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<CasePayload>(initial);

  async function submit(event: FormEvent) {
    event.preventDefault();
    await onSave(form);
  }

  return (
    <section className="editor-layout">
      <form className="document-form" onSubmit={submit}>
        <div className="panel-heading">
          <h2>{caseFile ? "Edit Case" : "Initiate Case"}</h2>
          <div className="button-row">
            <button className="ghost" onClick={onCancel} type="button">
              Cancel
            </button>
            <button className="primary" disabled={busy} type="submit">
              <CheckCircle2 />
              Save
            </button>
          </div>
        </div>
        <div className="form-grid two-col">
          <label className="wide">
            Document Title
            <input
              required
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
            />
          </label>
          <label className="wide">
            Department / Dte / Division / Lab
            <input
              required
              value={form.department_description}
              onChange={(event) =>
                setForm({ ...form, department_description: event.target.value })
              }
            />
          </label>
          <label>
            Date
            <input
              required
              type="date"
              value={form.document_date}
              onChange={(event) =>
                setForm({ ...form, document_date: event.target.value })
              }
            />
          </label>
          <label>
            Subject
            <input
              required
              value={form.subject}
              onChange={(event) => setForm({ ...form, subject: event.target.value })}
            />
          </label>
          <label className="wide">
            Body
            <textarea
              required
              rows={14}
              value={form.body}
              onChange={(event) => setForm({ ...form, body: event.target.value })}
            />
          </label>
        </div>
      </form>
      <LiveDocumentPreview payload={form} caseFile={caseFile} currentUser={currentUser} />
    </section>
  );
}

function LiveDocumentPreview({
  payload,
  caseFile,
  currentUser,
}: {
  payload: CasePayload;
  caseFile?: CaseFile;
  currentUser: User;
}) {
  const signer = caseFile?.initiator ?? currentUser;
  return (
    <aside className="paper-preview">
      <div className="paper">
        <h2>{payload.title || "Document Title"}</h2>
        <p className="paper-dept">
          {payload.department_description || "Department / Dte / Division / Lab"}
        </p>
        <dl className="paper-meta">
          <div>
            <dt>Reference</dt>
            <dd>{caseFile?.reference_no ?? "Draft"}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd>{payload.document_date ? formatDate(payload.document_date) : ""}</dd>
          </div>
          <div>
            <dt>Subject</dt>
            <dd>{payload.subject || "Subject"}</dd>
          </div>
        </dl>
        <div className="paper-body">
          {paragraphs(payload.body).length === 0 ? (
            <p className="muted">Body paragraphs</p>
          ) : (
            paragraphs(payload.body).map((paragraph, index) => (
              <p key={`${index}-${paragraph.slice(0, 20)}`}>
                <strong>{index + 1}.</strong>
                <span>{paragraph}</span>
              </p>
            ))
          )}
        </div>
        {caseFile && caseFile.attachments.length > 0 && (
          <div className="paper-annexures">
            <strong>Annexures / Flags</strong>
            {caseFile.attachments.map((attachment) => (
              <p key={attachment.id}>
                {attachment.annexure_no} - {attachment.title}
              </p>
            ))}
          </div>
        )}
        <div className="signature-block">
          <strong>{signer.full_name}</strong>
          <span>{signer.designation}</span>
          <span>{signer.department}</span>
          <span>{signer.office_lab}</span>
          {signer.contact_office && <span>{signer.contact_office}</span>}
        </div>
      </div>
    </aside>
  );
}

function CaseDetail({
  token,
  user,
  caseFile,
  onEdit,
  onDelete,
  onRefresh,
}: {
  token: string;
  user: User;
  caseFile: CaseFile;
  onEdit: (caseFile: CaseFile) => void;
  onDelete: (caseFile: CaseFile) => Promise<void>;
  onRefresh: (caseId: number) => Promise<CaseFile>;
}) {
  const [error, setError] = useState("");
  const [comment, setComment] = useState("");
  const [annexureNo, setAnnexureNo] = useState("");
  const [annexureTitle, setAnnexureTitle] = useState("");
  const [annexureDescription, setAnnexureDescription] = useState("");
  const [annexureFile, setAnnexureFile] = useState<File | null>(null);
  const [targetRole, setTargetRole] = useState<UserRole>("recommending_authority");
  const [targetUsers, setTargetUsers] = useState<User[]>([]);
  const [targetUserId, setTargetUserId] = useState("");
  const [routeNotes, setRouteNotes] = useState("");
  const [approvalNotes, setApprovalNotes] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const canEdit =
    (user.role === "admin" || user.id === caseFile.initiator.id) &&
    !["approved", "closed"].includes(caseFile.status);
  const canAttach = user.role === "admin" || user.id === caseFile.initiator.id;
  const isHolder = user.role === "admin" || user.id === caseFile.current_holder.id;
  const canApprove =
    isHolder &&
    (user.role === "approving_authority" || user.role === "admin") &&
    caseFile.status !== "approved" &&
    caseFile.status !== "closed";

  useEffect(() => {
    let mounted = true;
    api
      .users(token, targetRole)
      .then((users) => {
        if (!mounted) return;
        setTargetUsers(users);
        setTargetUserId((current) =>
          users.some((item) => String(item.id) === current) ? current : "",
        );
      })
      .catch((err) => setError(displayError(err)));
    return () => {
      mounted = false;
    };
  }, [targetRole, token]);

  useEffect(() => {
    return () => {
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [pdfUrl]);

  useEffect(() => {
    setPdfUrl(null);
    setError("");
  }, [caseFile.id]);

  async function showPdf(includeAttachments: boolean) {
    setBusy(true);
    setError("");
    try {
      const url = await api.pdfUrl(token, caseFile.id, includeAttachments);
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
      setPdfUrl(url);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function addComment(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.comment(token, caseFile.id, comment);
      setComment("");
      await onRefresh(caseFile.id);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function uploadAttachment(event: FormEvent) {
    event.preventDefault();
    if (!annexureFile) return;
    setBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("annexure_no", annexureNo);
      formData.append("title", annexureTitle);
      formData.append("description", annexureDescription);
      formData.append("file", annexureFile);
      await api.uploadAttachment(token, caseFile.id, formData);
      setAnnexureNo("");
      setAnnexureTitle("");
      setAnnexureDescription("");
      setAnnexureFile(null);
      await onRefresh(caseFile.id);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAttachment(attachmentId: number) {
    setBusy(true);
    setError("");
    try {
      await api.deleteAttachment(token, caseFile.id, attachmentId);
      await onRefresh(caseFile.id);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function forward(event: FormEvent) {
    event.preventDefault();
    if (!targetUserId) return;
    setBusy(true);
    setError("");
    try {
      await api.forward(token, caseFile.id, {
        target_role: targetRole,
        target_user_id: Number(targetUserId),
        notes: routeNotes || undefined,
      });
      setRouteNotes("");
      await onRefresh(caseFile.id);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function approveCase() {
    setBusy(true);
    setError("");
    try {
      await api.approveCase(token, caseFile.id, approvalNotes || undefined);
      setApprovalNotes("");
      await onRefresh(caseFile.id);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteCase() {
    const ok = window.confirm(
      `Delete ${caseFile.reference_no}? This removes the case, comments, movement history, and annexures.`,
    );
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await onDelete(caseFile);
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="case-detail">
      <header className="detail-header">
        <div>
          <p className="eyebrow">{caseFile.reference_no}</p>
          <h2>{caseFile.subject}</h2>
          <div className="meta-line">
            <span className={`pill ${caseStatusClass(caseFile)}`}>
              {caseStatusLabel(caseFile)}
            </span>
            <span>Workflow: {workflowStateText(caseFile)}</span>
            <span>Holder: {caseFile.current_holder.full_name}</span>
            <span>Initiator: {caseFile.initiator.full_name}</span>
          </div>
        </div>
        <div className="button-row">
          {canEdit && (
            <button className="secondary" onClick={() => onEdit(caseFile)} type="button">
              <FileText />
              Edit
            </button>
          )}
          <button
            className="secondary"
            disabled={busy}
            onClick={() => showPdf(false)}
            type="button"
          >
            <Download />
            Document PDF
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => showPdf(true)}
            type="button"
          >
            <Download />
            Full Packet
          </button>
          {user.role === "admin" && (
            <button className="danger-button" disabled={busy} onClick={deleteCase} type="button">
              <Trash2 />
              Delete Case
            </button>
          )}
        </div>
      </header>

      {error && <div className="alert danger">{error}</div>}

      <section className="detail-grid">
        <LiveDocumentPreview
          payload={{
            title: caseFile.title,
            department_description: caseFile.department_description,
            document_date: caseFile.document_date,
            subject: caseFile.subject,
            body: caseFile.body,
          }}
          caseFile={caseFile}
          currentUser={user}
        />

        <div className="workflow-panel">
          <section className="panel-section">
            <div className="panel-heading">
              <h3>Route File</h3>
              <Send />
            </div>
            <form className="form-grid" onSubmit={forward}>
              <label>
                Role
                <select
                  disabled={!isHolder}
                  value={targetRole}
                  onChange={(event) => setTargetRole(event.target.value as UserRole)}
                >
                  {workflowRoles.map((role) => (
                    <option key={role} value={role}>
                      {roleLabels[role]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Name
                <select
                  disabled={!isHolder}
                  required
                  value={targetUserId}
                  onChange={(event) => setTargetUserId(event.target.value)}
                >
                  <option value="">Select user</option>
                  {targetUsers.map((target) => (
                    <option key={target.id} value={target.id}>
                      {target.full_name} - {target.designation}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Notes
                <textarea
                  disabled={!isHolder}
                  rows={3}
                  value={routeNotes}
                  onChange={(event) => setRouteNotes(event.target.value)}
                />
              </label>
              <button className="primary" disabled={!isHolder || busy} type="submit">
                <Send />
                Forward
              </button>
            </form>
          </section>

          {canApprove && (
            <section className="panel-section">
              <div className="panel-heading">
                <h3>Approval</h3>
                <CheckCircle2 />
              </div>
              <textarea
                rows={3}
                value={approvalNotes}
                onChange={(event) => setApprovalNotes(event.target.value)}
              />
              <button className="primary" disabled={busy} onClick={approveCase} type="button">
                <CheckCircle2 />
                Approve Case
              </button>
            </section>
          )}

          <section className="panel-section">
            <div className="panel-heading">
              <h3>Comments</h3>
              <MessageSquare />
            </div>
            <form className="comment-form" onSubmit={addComment}>
              <textarea
                required
                rows={3}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
              />
              <button className="secondary" disabled={busy} type="submit">
                <MessageSquare />
                Add Comment
              </button>
            </form>
            <div className="timeline">
              {caseFile.comments.length === 0 ? (
                <p className="muted">No comments.</p>
              ) : (
                caseFile.comments.map((item) => (
                  <article key={item.id}>
                    <strong>{item.author.full_name}</strong>
                    <time>{formatDateTime(item.created_at)}</time>
                    <p>{item.body}</p>
                  </article>
                ))
              )}
            </div>
          </section>
        </div>
      </section>

      <section className="lower-grid">
        <section className="panel-section">
          <div className="panel-heading">
            <h3>Annexures / Flags</h3>
            <Paperclip />
          </div>
          <div className="attachment-list">
            {caseFile.attachments.length === 0 ? (
              <p className="muted">No annexures.</p>
            ) : (
              caseFile.attachments.map((attachment) => (
                <article key={attachment.id} className="attachment-row">
                  <div>
                    <strong>
                      {attachment.annexure_no} - {attachment.title}
                    </strong>
                    <span>{attachment.original_filename}</span>
                  </div>
                  {canAttach && (
                    <button
                      className="icon-button danger"
                      disabled={busy}
                      onClick={() => deleteAttachment(attachment.id)}
                      title="Delete annexure"
                      type="button"
                    >
                      <Trash2 />
                    </button>
                  )}
                </article>
              ))
            )}
          </div>

          {canAttach && (
            <form className="form-grid two-col attachment-form" onSubmit={uploadAttachment}>
              <label>
                Annexure No.
                <input
                  required
                  value={annexureNo}
                  onChange={(event) => setAnnexureNo(event.target.value)}
                />
              </label>
              <label>
                Title
                <input
                  required
                  value={annexureTitle}
                  onChange={(event) => setAnnexureTitle(event.target.value)}
                />
              </label>
              <label className="wide">
                Description
                <input
                  value={annexureDescription}
                  onChange={(event) => setAnnexureDescription(event.target.value)}
                />
              </label>
              <label className="wide">
                File
                <input
                  accept=".pdf,.png,.jpg,.jpeg"
                  required
                  type="file"
                  onChange={(event) => setAnnexureFile(event.target.files?.[0] ?? null)}
                />
              </label>
              <button className="secondary wide" disabled={busy} type="submit">
                <Paperclip />
                Add Annexure
              </button>
            </form>
          )}
        </section>

        <section className="panel-section">
          <div className="panel-heading">
            <h3>Movement</h3>
            <Clock3 />
          </div>
          <div className="timeline compact">
            {movementRoutes(caseFile).map((route) => (
              <article key={route.id}>
                <strong>{route.action.replace("_", " ")}</strong>
                <time>{formatDateTime(route.created_at)}</time>
                <p>{userMovementLabel(route.from_user)}</p>
                <p className="movement-arrow">to</p>
                <p>{userMovementLabel(route.to_user)}</p>
                {route.notes && <p>{route.notes}</p>}
              </article>
            ))}
          </div>
        </section>
      </section>

      {pdfUrl && (
        <section className="pdf-viewer">
          <div className="panel-heading">
            <h3>PDF Preview</h3>
            <a className="secondary link-button" href={pdfUrl} target="_blank" rel="noreferrer">
              <Download />
              Open
            </a>
          </div>
          <iframe src={pdfUrl} title="Case PDF preview" />
        </section>
      )}
    </section>
  );
}

function AccountPanel({ token, user }: { token: string; user: User }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (newPassword !== confirmPassword) {
      setError("New password and confirm password do not match");
      return;
    }
    setBusy(true);
    try {
      await api.changePassword(token, {
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Password changed successfully.");
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-panel">
      <div className="panel-heading">
        <div>
          <h2>Password</h2>
          <p className="list-count">{user.full_name} - {roleLabels[user.role]}</p>
        </div>
        <KeyRound />
      </div>
      {error && <div className="alert danger">{error}</div>}
      {notice && <div className="alert success">{notice}</div>}
      <form className="form-grid two-col" onSubmit={submit}>
        <label className="wide">
          Current Password
          <input
            required
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </label>
        <label>
          New Password
          <input
            minLength={8}
            required
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
        </label>
        <label>
          Confirm New Password
          <input
            minLength={8}
            required
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </label>
        <button className="primary wide" disabled={busy} type="submit">
          <KeyRound />
          Change Password
        </button>
      </form>
    </section>
  );
}

function AdminPanel({ token, onChanged }: { token: string; onChanged: () => Promise<void> }) {
  const [pending, setPending] = useState<User[]>([]);
  const [approved, setApproved] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [busyUserId, setBusyUserId] = useState<number | null>(null);

  const loadUsers = useCallback(async () => {
    setError("");
    try {
      const [pendingUsers, approvedUsers] = await Promise.all([
        api.pendingUsers(token),
        api.approvedUsers(token),
      ]);
      setPending(pendingUsers);
      setApproved(approvedUsers);
    } catch (err) {
      setError(displayError(err));
    }
  }, [token]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function decide(userId: number, action: "approve" | "reject") {
    setBusyUserId(userId);
    setError("");
    try {
      if (action === "approve") {
        await api.approveUser(token, userId);
      } else {
        await api.rejectUser(token, userId);
      }
      await loadUsers();
      await onChanged();
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusyUserId(null);
    }
  }

  async function deleteApprovedUser(person: User) {
    const ok = window.confirm(
      `Delete approved user ${person.full_name}? This is only allowed if the user is not linked to case history.`,
    );
    if (!ok) return;
    setBusyUserId(person.id);
    setError("");
    try {
      await api.deleteUser(token, person.id);
      await loadUsers();
      await onChanged();
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusyUserId(null);
    }
  }

  async function resetPassword(person: User) {
    const ok = window.confirm(
      `Reset password for ${person.full_name} to default@123? The user should change it after login.`,
    );
    if (!ok) return;
    setBusyUserId(person.id);
    setError("");
    try {
      await api.resetUserPassword(token, person.id);
      await loadUsers();
      await onChanged();
    } catch (err) {
      setError(displayError(err));
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <section className="admin-panel">
      {error && <div className="alert danger">{error}</div>}
      <div className="panel-heading">
        <h2>Pending Signups</h2>
        <button className="icon-button" onClick={loadUsers} title="Refresh" type="button">
          <RefreshCw />
        </button>
      </div>
      {pending.length === 0 ? (
        <p className="muted">No pending accounts.</p>
      ) : (
        <div className="approval-list">
          {pending.map((person) => (
            <article className="approval-row" key={person.id}>
              <div>
                <strong>{person.full_name}</strong>
                <span>
                  {person.designation}, {person.department}, {person.office_lab}
                </span>
                <small>{roleLabels[person.role]}</small>
              </div>
              <div className="button-row">
                <button
                  className="secondary"
                  disabled={busyUserId === person.id}
                  onClick={() => decide(person.id, "reject")}
                  type="button"
                >
                  Reject
                </button>
                <button
                  className="primary"
                  disabled={busyUserId === person.id}
                  onClick={() => decide(person.id, "approve")}
                  type="button"
                >
                  <CheckCircle2 />
                  Approve
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="panel-heading admin-subheading">
        <h2>Approved Users</h2>
        <span className="count-badge">{approved.length}</span>
      </div>
      {approved.length === 0 ? (
        <p className="muted">No approved signup users yet.</p>
      ) : (
        <div className="approval-list">
          {approved.map((person) => (
            <article className="approval-row" key={person.id}>
              <div>
                <strong>{person.full_name}</strong>
                <span>
                  {person.designation}, {person.department}, {person.office_lab}
                </span>
                <small>
                  {roleLabels[person.role]}
                  {person.approved_at ? ` - Approved ${formatDateTime(person.approved_at)}` : ""}
                </small>
              </div>
              <div className="button-row">
                <span className="pill approved">Approved</span>
                <button
                  className="secondary"
                  disabled={busyUserId === person.id}
                  onClick={() => resetPassword(person)}
                  type="button"
                >
                  <KeyRound />
                  Reset Password
                </button>
                <button
                  className="danger-button"
                  disabled={busyUserId === person.id}
                  onClick={() => deleteApprovedUser(person)}
                  type="button"
                >
                  <Trash2 />
                  Delete User
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
