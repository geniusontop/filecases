from __future__ import annotations

import shutil
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import (
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from .config import get_settings
from .database import Base, SessionLocal, engine, get_db
from .dependencies import get_current_user, require_admin
from .models import (
    AccountStatus,
    Attachment,
    Case,
    CaseRoute,
    CaseStatus,
    Comment,
    RouteAction,
    User,
    UserRole,
)
from .pdf import attachment_path, build_case_packet_pdf, build_case_pdf
from .schemas import (
    CaseCreate,
    CaseRead,
    CaseUpdate,
    CommentCreate,
    CommentRead,
    DashboardSummary,
    ForwardRequest,
    LoginRequest,
    PasswordChangeRequest,
    StatusActionRequest,
    Token,
    UserCreate,
    UserRead,
)
from .security import create_access_token, hash_password, verify_password


settings = get_settings()

app = FastAPI(title=settings.app_name)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg"}
ALLOWED_CONTENT_TYPES = {"application/pdf", "image/png", "image/jpeg"}


def detect_allowed_content_type(path: Path) -> str | None:
    header = path.read_bytes()[:16]
    if header.startswith(b"%PDF-"):
        return "application/pdf"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if header.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    return None


@app.on_event("startup")
def on_startup() -> None:
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed_admin(db)


def seed_admin(db: Session) -> None:
    admin_email = settings.admin_email.lower()
    existing = db.scalar(select(User).where(User.email == admin_email))
    if existing:
        changed = False
        if not verify_password(settings.admin_password, existing.hashed_password):
            existing.hashed_password = hash_password(settings.admin_password)
            changed = True
        if existing.role != UserRole.ADMIN:
            existing.role = UserRole.ADMIN
            changed = True
        if existing.account_status != AccountStatus.APPROVED:
            existing.account_status = AccountStatus.APPROVED
            existing.approved_at = datetime.now(timezone.utc)
            changed = True
        if existing.full_name != settings.admin_name:
            existing.full_name = settings.admin_name
            changed = True
        if changed:
            db.commit()
        return
    admin = User(
        email=admin_email,
        hashed_password=hash_password(settings.admin_password),
        full_name=settings.admin_name,
        designation="Administrator",
        department="System",
        office_lab="Administration",
        contact_office=None,
        role=UserRole.ADMIN,
        account_status=AccountStatus.APPROVED,
        approved_at=datetime.now(timezone.utc),
    )
    db.add(admin)
    db.commit()


def load_case(db: Session, case_id: int) -> Case:
    result = db.execute(
        select(Case)
        .where(Case.id == case_id)
        .options(
            joinedload(Case.initiator),
            joinedload(Case.current_holder),
            joinedload(Case.attachments).joinedload(Attachment.uploaded_by),
            joinedload(Case.comments).joinedload(Comment.author),
            joinedload(Case.routes).joinedload(CaseRoute.from_user),
            joinedload(Case.routes).joinedload(CaseRoute.to_user),
        )
    )
    case = result.unique().scalar_one_or_none()
    if case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found")
    return case


def is_case_participant(case: Case, user: User) -> bool:
    if user.role == UserRole.ADMIN:
        return True
    if case.initiator_id == user.id or case.current_holder_id == user.id:
        return True
    return any(route.from_user_id == user.id or route.to_user_id == user.id for route in case.routes)


def require_case_access(case: Case, user: User) -> None:
    if not is_case_participant(case, user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="No case access")


def require_case_holder(case: Case, user: User) -> None:
    if user.role != UserRole.ADMIN and case.current_holder_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the current case holder can route this case",
        )


def generate_reference(db: Session) -> str:
    year = datetime.now(timezone.utc).year
    count = db.scalar(select(func.count(Case.id)).where(Case.reference_no.like(f"FC-{year}-%")))
    return f"FC-{year}-{int(count or 0) + 1:05d}"


def normalize_role(role: UserRole) -> UserRole:
    if role == UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Admin role cannot be requested through signup",
        )
    return role


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/auth/signup", response_model=UserRead, status_code=status.HTTP_201_CREATED)
def signup(payload: UserCreate, db: Session = Depends(get_db)) -> User:
    existing = db.scalar(select(User).where(User.email == payload.email.lower()))
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already exists")
    user = User(
        email=payload.email.lower(),
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        designation=payload.designation.strip(),
        department=payload.department.strip(),
        office_lab=payload.office_lab.strip(),
        contact_office=payload.contact_office.strip() if payload.contact_office else None,
        role=normalize_role(payload.role),
        account_status=AccountStatus.PENDING,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@app.post("/auth/login", response_model=Token)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> Token:
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    if user is None or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    if user.account_status != AccountStatus.APPROVED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Account is {user.account_status.value}",
        )
    return Token(access_token=create_access_token(str(user.id)), user=user)


@app.get("/auth/me", response_model=UserRead)
def me(user: User = Depends(get_current_user)) -> User:
    return user


@app.post("/auth/change-password", response_model=UserRead)
def change_password(
    payload: PasswordChangeRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> User:
    db_user = db.get(User, user.id)
    if db_user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if not verify_password(payload.current_password, db_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    if verify_password(payload.new_password, db_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password must be different from current password",
        )
    db_user.hashed_password = hash_password(payload.new_password)
    db.commit()
    db.refresh(db_user)
    return db_user


@app.get("/admin/pending-users", response_model=list[UserRead])
def pending_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[User]:
    return list(
        db.scalars(
            select(User).where(User.account_status == AccountStatus.PENDING).order_by(User.created_at)
        )
    )


@app.get("/admin/approved-users", response_model=list[UserRead])
def approved_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> list[User]:
    return list(
        db.scalars(
            select(User)
            .where(
                User.account_status == AccountStatus.APPROVED,
                User.role != UserRole.ADMIN,
            )
            .order_by(User.approved_at.desc(), User.full_name)
        )
    )


@app.get("/users", response_model=list[UserRead])
def users(
    role: UserRole | None = None,
    approved_only: bool = True,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> list[User]:
    clauses = []
    if role is not None:
        clauses.append(User.role == role)
    if approved_only:
        clauses.append(User.account_status == AccountStatus.APPROVED)
    query = select(User).order_by(User.full_name)
    if clauses:
        query = query.where(and_(*clauses))
    return list(db.scalars(query))


@app.post("/admin/users/{user_id}/approve", response_model=UserRead)
def approve_user(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    user.account_status = AccountStatus.APPROVED
    user.approved_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)
    return user


@app.post("/admin/users/{user_id}/reject", response_model=UserRead)
def reject_user(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.role == UserRole.ADMIN:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot reject admin")
    user.account_status = AccountStatus.REJECTED
    db.commit()
    db.refresh(user)
    return user


@app.post("/admin/users/{user_id}/reset-password", response_model=UserRead)
def reset_user_password(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.role == UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Admin password cannot be reset here",
        )
    user.hashed_password = hash_password("default@123")
    db.commit()
    db.refresh(user)
    return user


@app.delete("/admin/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.role == UserRole.ADMIN:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot delete admin")

    reference_count = sum(
        int(count or 0)
        for count in [
            db.scalar(select(func.count(Case.id)).where(Case.initiator_id == user.id)),
            db.scalar(select(func.count(Case.id)).where(Case.current_holder_id == user.id)),
            db.scalar(select(func.count(Attachment.id)).where(Attachment.uploaded_by_id == user.id)),
            db.scalar(select(func.count(Comment.id)).where(Comment.author_id == user.id)),
            db.scalar(select(func.count(CaseRoute.id)).where(CaseRoute.from_user_id == user.id)),
            db.scalar(select(func.count(CaseRoute.id)).where(CaseRoute.to_user_id == user.id)),
        ]
    )
    if reference_count:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "This user is linked to case history. Delete related case files first, "
                "then delete the user."
            ),
        )

    db.delete(user)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/dashboard", response_model=DashboardSummary)
def dashboard(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> DashboardSummary:
    if user.role == UserRole.ADMIN:
        pending = int(
            db.scalar(select(func.count(User.id)).where(User.account_status == AccountStatus.PENDING))
            or 0
        )
        my_cases = int(db.scalar(select(func.count(Case.id))) or 0)
        with_me = my_cases
    else:
        pending = 0
        my_cases = int(
            db.scalar(
                select(func.count(Case.id)).where(
                    or_(Case.initiator_id == user.id, Case.current_holder_id == user.id)
                )
            )
            or 0
        )
        with_me = int(db.scalar(select(func.count(Case.id)).where(Case.current_holder_id == user.id)) or 0)
    approved = int(db.scalar(select(func.count(Case.id)).where(Case.status == CaseStatus.APPROVED)) or 0)
    return DashboardSummary(
        pending_users=pending,
        my_cases=my_cases,
        with_me=with_me,
        approved_cases=approved,
    )


@app.post("/cases", response_model=CaseRead, status_code=status.HTTP_201_CREATED)
def create_case(
    payload: CaseCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = Case(
        reference_no=generate_reference(db),
        title=payload.title.strip(),
        department_description=payload.department_description.strip(),
        document_date=payload.document_date,
        subject=payload.subject.strip(),
        body=payload.body.strip(),
        initiator_id=user.id,
        current_holder_id=user.id,
        status=CaseStatus.DRAFT,
    )
    db.add(case)
    db.flush()
    db.add(
        CaseRoute(
            case_id=case.id,
            from_user_id=None,
            to_user_id=user.id,
            target_role=user.role,
            action=RouteAction.CREATED,
            notes="Case initiated",
        )
    )
    db.commit()
    return load_case(db, case.id)


@app.get("/cases", response_model=list[CaseRead])
def list_cases(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[Case]:
    query = (
        select(Case)
        .options(
            joinedload(Case.initiator),
            joinedload(Case.current_holder),
            joinedload(Case.attachments).joinedload(Attachment.uploaded_by),
            joinedload(Case.comments).joinedload(Comment.author),
            joinedload(Case.routes).joinedload(CaseRoute.from_user),
            joinedload(Case.routes).joinedload(CaseRoute.to_user),
        )
        .order_by(Case.updated_at.desc())
    )
    if user.role != UserRole.ADMIN:
        routed_case_ids = select(CaseRoute.case_id).where(
            or_(CaseRoute.from_user_id == user.id, CaseRoute.to_user_id == user.id)
        )
        query = query.where(
            or_(
                Case.initiator_id == user.id,
                Case.current_holder_id == user.id,
                Case.id.in_(routed_case_ids),
            )
        )
    return list(db.scalars(query).unique())


@app.get("/cases/{case_id}", response_model=CaseRead)
def get_case(
    case_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = load_case(db, case_id)
    require_case_access(case, user)
    return case


@app.put("/cases/{case_id}", response_model=CaseRead)
def update_case(
    case_id: int,
    payload: CaseUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = load_case(db, case_id)
    require_case_access(case, user)
    if user.role != UserRole.ADMIN and case.initiator_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the initiator can edit the document body",
        )
    if case.status in {CaseStatus.APPROVED, CaseStatus.CLOSED}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Approved or closed cases cannot be edited",
        )
    case.title = payload.title.strip()
    case.department_description = payload.department_description.strip()
    case.document_date = payload.document_date
    case.subject = payload.subject.strip()
    case.body = payload.body.strip()
    db.commit()
    return load_case(db, case.id)


@app.post("/cases/{case_id}/comments", response_model=CommentRead, status_code=status.HTTP_201_CREATED)
def add_comment(
    case_id: int,
    payload: CommentCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Comment:
    case = load_case(db, case_id)
    require_case_access(case, user)
    comment = Comment(case_id=case.id, author_id=user.id, body=payload.body.strip())
    db.add(comment)
    db.commit()
    db.refresh(comment)
    return comment


@app.post("/cases/{case_id}/forward", response_model=CaseRead)
def forward_case(
    case_id: int,
    payload: ForwardRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = load_case(db, case_id)
    require_case_holder(case, user)
    if payload.target_role == UserRole.ADMIN:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Select a workflow role")
    target = db.get(User, payload.target_user_id)
    if target is None or target.account_status != AccountStatus.APPROVED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found")
    if target.role != payload.target_role:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected user does not match the chosen role",
        )
    action = RouteAction.FORWARDED
    new_status = CaseStatus.IN_REVIEW
    route_notes = payload.notes.strip() if payload.notes else None
    if target.id == case.initiator_id and user.id != target.id:
        action = RouteAction.RETURNED
        if case.status == CaseStatus.APPROVED:
            new_status = CaseStatus.APPROVED
            route_notes = route_notes or "Returned with approval"
        else:
            new_status = CaseStatus.RETURNED
    case.current_holder_id = target.id
    case.status = new_status
    db.add(
        CaseRoute(
            case_id=case.id,
            from_user_id=user.id,
            to_user_id=target.id,
            target_role=payload.target_role,
            action=action,
            notes=route_notes,
        )
    )
    db.commit()
    return load_case(db, case.id)


@app.post("/cases/{case_id}/approve", response_model=CaseRead)
def approve_case(
    case_id: int,
    payload: StatusActionRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = load_case(db, case_id)
    require_case_holder(case, user)
    if user.role not in {UserRole.APPROVING, UserRole.ADMIN}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only approving authorities can approve a case",
        )
    if case.status == CaseStatus.APPROVED:
        return case
    case.status = CaseStatus.APPROVED
    db.add(
        CaseRoute(
            case_id=case.id,
            from_user_id=user.id,
            to_user_id=user.id,
            target_role=user.role,
            action=RouteAction.APPROVED,
            notes=payload.notes.strip() if payload.notes else "Approved",
        )
    )
    db.commit()
    return load_case(db, case.id)


@app.post("/cases/{case_id}/attachments", response_model=CaseRead, status_code=status.HTTP_201_CREATED)
def add_attachment(
    case_id: int,
    annexure_no: str = Form(...),
    title: str = Form(...),
    description: str | None = Form(None),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = load_case(db, case_id)
    require_case_access(case, user)
    if user.role != UserRole.ADMIN and user.id != case.initiator_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the initiator can add annexures",
        )
    original = Path(file.filename or "attachment").name
    suffix = Path(original).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only PDF, PNG, JPG, and JPEG files are supported",
        )

    case_dir = settings.storage_dir / "cases" / str(case.id)
    case_dir.mkdir(parents=True, exist_ok=True)
    stored = f"{uuid4().hex}{suffix}"
    destination = case_dir / stored
    max_bytes = settings.max_upload_mb * 1024 * 1024
    bytes_written = 0
    with destination.open("wb") as out_file:
        while chunk := file.file.read(1024 * 1024):
            bytes_written += len(chunk)
            if bytes_written > max_bytes:
                out_file.close()
                destination.unlink(missing_ok=True)
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"Attachment exceeds {settings.max_upload_mb} MB",
            )
            out_file.write(chunk)

    detected_content_type = detect_allowed_content_type(destination)
    if detected_content_type not in ALLOWED_CONTENT_TYPES:
        destination.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File content must be a valid PDF, PNG, JPG, or JPEG",
        )

    attachment = Attachment(
        case_id=case.id,
        annexure_no=annexure_no.strip(),
        title=title.strip(),
        description=description.strip() if description else None,
        original_filename=original,
        stored_filename=stored,
        content_type=detected_content_type,
        size_bytes=bytes_written,
        uploaded_by_id=user.id,
    )
    db.add(attachment)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        destination.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Annexure number already exists for this case",
        )
    return load_case(db, case.id)


@app.delete("/cases/{case_id}/attachments/{attachment_id}", response_model=CaseRead)
def delete_attachment(
    case_id: int,
    attachment_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Case:
    case = load_case(db, case_id)
    require_case_access(case, user)
    if user.role != UserRole.ADMIN and user.id != case.initiator_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the initiator can delete annexures",
        )
    attachment = db.get(Attachment, attachment_id)
    if attachment is None or attachment.case_id != case.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found")
    path = attachment_path(settings.storage_dir, attachment)
    db.delete(attachment)
    db.commit()
    path.unlink(missing_ok=True)
    case_dir = settings.storage_dir / "cases" / str(case.id)
    if case_dir.exists() and not any(case_dir.iterdir()):
        shutil.rmtree(case_dir)
    return load_case(db, case.id)


@app.delete("/cases/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_case(
    case_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> Response:
    case = load_case(db, case_id)
    case_dir = settings.storage_dir / "cases" / str(case.id)
    db.delete(case)
    db.commit()
    if case_dir.exists():
        shutil.rmtree(case_dir)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/cases/{case_id}/pdf")
def case_pdf(
    case_id: int,
    include_attachments: bool = False,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    case = load_case(db, case_id)
    require_case_access(case, user)
    pdf_bytes = (
        build_case_packet_pdf(case, settings.storage_dir)
        if include_attachments
        else build_case_pdf(case)
    )
    filename = f"{case.reference_no}{'-packet' if include_attachments else ''}.pdf"
    return Response(
        pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )
