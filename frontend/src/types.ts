export type UserRole =
  | "normal_user"
  | "recommending_authority"
  | "approving_authority"
  | "admin";

export type AccountStatus = "pending" | "approved" | "rejected";
export type CaseStatus = "draft" | "in_review" | "returned" | "approved" | "closed";
export type RouteAction = "created" | "forwarded" | "returned" | "approved";

export interface User {
  id: number;
  email: string;
  full_name: string;
  designation: string;
  department: string;
  office_lab: string;
  contact_office: string | null;
  role: UserRole;
  account_status: AccountStatus;
  created_at: string;
  approved_at: string | null;
}

export interface Attachment {
  id: number;
  annexure_no: string;
  title: string;
  description: string | null;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  uploaded_by: User;
  created_at: string;
}

export interface Comment {
  id: number;
  body: string;
  author: User;
  created_at: string;
}

export interface Route {
  id: number;
  from_user: User | null;
  to_user: User;
  target_role: UserRole;
  action: RouteAction;
  notes: string | null;
  created_at: string;
}

export interface CaseFile {
  id: number;
  reference_no: string;
  title: string;
  department_description: string;
  document_date: string;
  subject: string;
  body: string;
  status: CaseStatus;
  initiator: User;
  current_holder: User;
  attachments: Attachment[];
  comments: Comment[];
  routes: Route[];
  created_at: string;
  updated_at: string;
}

export interface CasePayload {
  title: string;
  department_description: string;
  document_date: string;
  subject: string;
  body: string;
}

export interface DashboardSummary {
  pending_users: number;
  my_cases: number;
  with_me: number;
  approved_cases: number;
}
