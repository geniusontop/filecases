import type {
  CaseFile,
  CasePayload,
  DashboardSummary,
  User,
  UserRole,
} from "./types";

export const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function detailToMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          return String((item as { msg: unknown }).msg);
        }
        return JSON.stringify(item);
      })
      .filter(Boolean)
      .join("; ");
  }
  if (detail && typeof detail === "object") return JSON.stringify(detail);
  return fallback;
}

async function request<T>(
  token: string | null,
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });
  if (!response.ok) {
    const fallback = `${response.status} ${response.statusText}`;
    let message = fallback;
    try {
      const data = await response.json();
      message = detailToMessage(data.detail, fallback);
    } catch {
      message = fallback;
    }
    throw new ApiError(response.status, message);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
}

export const api = {
  signup(payload: unknown) {
    return request<User>(null, "/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  login(payload: { email: string; password: string }) {
    return request<{ access_token: string; token_type: string; user: User }>(null, "/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  me(token: string) {
    return request<User>(token, "/auth/me");
  },
  changePassword(token: string, payload: { current_password: string; new_password: string }) {
    return request<User>(token, "/auth/change-password", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  dashboard(token: string) {
    return request<DashboardSummary>(token, "/dashboard");
  },
  pendingUsers(token: string) {
    return request<User[]>(token, "/admin/pending-users");
  },
  approvedUsers(token: string) {
    return request<User[]>(token, "/admin/approved-users");
  },
  approveUser(token: string, userId: number) {
    return request<User>(token, `/admin/users/${userId}/approve`, { method: "POST" });
  },
  rejectUser(token: string, userId: number) {
    return request<User>(token, `/admin/users/${userId}/reject`, { method: "POST" });
  },
  deleteUser(token: string, userId: number) {
    return request<void>(token, `/admin/users/${userId}`, { method: "DELETE" });
  },
  resetUserPassword(token: string, userId: number) {
    return request<User>(token, `/admin/users/${userId}/reset-password`, { method: "POST" });
  },
  users(token: string, role?: UserRole) {
    const query = role ? `?role=${role}` : "";
    return request<User[]>(token, `/users${query}`);
  },
  cases(token: string) {
    return request<CaseFile[]>(token, "/cases");
  },
  case(token: string, caseId: number) {
    return request<CaseFile>(token, `/cases/${caseId}`);
  },
  createCase(token: string, payload: CasePayload) {
    return request<CaseFile>(token, "/cases", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  updateCase(token: string, caseId: number, payload: CasePayload) {
    return request<CaseFile>(token, `/cases/${caseId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },
  comment(token: string, caseId: number, body: string) {
    return request(token, `/cases/${caseId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
  },
  forward(
    token: string,
    caseId: number,
    payload: { target_role: UserRole; target_user_id: number; notes?: string },
  ) {
    return request<CaseFile>(token, `/cases/${caseId}/forward`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  approveCase(token: string, caseId: number, notes?: string) {
    return request<CaseFile>(token, `/cases/${caseId}/approve`, {
      method: "POST",
      body: JSON.stringify({ notes }),
    });
  },
  uploadAttachment(token: string, caseId: number, formData: FormData) {
    return request<CaseFile>(token, `/cases/${caseId}/attachments`, {
      method: "POST",
      body: formData,
    });
  },
  deleteAttachment(token: string, caseId: number, attachmentId: number) {
    return request<CaseFile>(token, `/cases/${caseId}/attachments/${attachmentId}`, {
      method: "DELETE",
    });
  },
  deleteCase(token: string, caseId: number) {
    return request<void>(token, `/cases/${caseId}`, {
      method: "DELETE",
    });
  },
  async pdfUrl(token: string, caseId: number, includeAttachments = false) {
    const response = await fetch(
      `${API_BASE}/cases/${caseId}/pdf?include_attachments=${includeAttachments}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) {
      throw new ApiError(response.status, "Unable to generate PDF");
    }
    return URL.createObjectURL(await response.blob());
  },
};
