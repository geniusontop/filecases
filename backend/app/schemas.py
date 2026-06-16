from datetime import date, datetime
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .models import AccountStatus, CaseStatus, RouteAction, UserRole


EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_internal_email(value: str) -> str:
    email = value.strip().lower()
    if not EMAIL_PATTERN.match(email):
        raise ValueError("Enter a valid email address")
    return email


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: "UserRead"


class UserCreate(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8)
    full_name: str = Field(min_length=2, max_length=255)
    designation: str = Field(min_length=2, max_length=255)
    department: str = Field(min_length=2, max_length=255)
    office_lab: str = Field(min_length=2, max_length=255)
    contact_office: str | None = Field(default=None, max_length=100)
    role: UserRole

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return normalize_internal_email(value)


class UserRead(BaseModel):
    id: int
    email: str
    full_name: str
    designation: str
    department: str
    office_lab: str
    contact_office: str | None
    role: UserRole
    account_status: AccountStatus
    created_at: datetime
    approved_at: datetime | None

    model_config = ConfigDict(from_attributes=True)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return normalize_internal_email(value)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=8, max_length=128)


class CaseBase(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    department_description: str = Field(min_length=2, max_length=500)
    document_date: date
    subject: str = Field(min_length=3, max_length=500)
    body: str = Field(min_length=3)


class CaseCreate(CaseBase):
    pass


class CaseUpdate(CaseBase):
    pass


class AttachmentRead(BaseModel):
    id: int
    annexure_no: str
    title: str
    description: str | None
    original_filename: str
    content_type: str
    size_bytes: int
    uploaded_by: UserRead
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CommentCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)


class CommentRead(BaseModel):
    id: int
    body: str
    author: UserRead
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class RouteRead(BaseModel):
    id: int
    from_user: UserRead | None
    to_user: UserRead
    target_role: UserRole
    action: RouteAction
    notes: str | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CaseRead(BaseModel):
    id: int
    reference_no: str
    title: str
    department_description: str
    document_date: date
    subject: str
    body: str
    status: CaseStatus
    initiator: UserRead
    current_holder: UserRead
    attachments: list[AttachmentRead]
    comments: list[CommentRead]
    routes: list[RouteRead]
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ForwardRequest(BaseModel):
    target_role: UserRole
    target_user_id: int
    notes: str | None = Field(default=None, max_length=4000)


class StatusActionRequest(BaseModel):
    notes: str | None = Field(default=None, max_length=4000)


class DashboardSummary(BaseModel):
    pending_users: int
    my_cases: int
    with_me: int
    approved_cases: int


Token.model_rebuild()
