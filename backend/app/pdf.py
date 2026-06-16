from __future__ import annotations

from html import escape
from io import BytesIO
from pathlib import Path

from PIL import Image
from pypdf import PdfReader, PdfWriter
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from .models import Attachment, Case


def _safe(value: object) -> str:
    return escape(str(value), quote=True)


def _user_label(user: object | None) -> str:
    if user is None:
        return "System"
    full_name = _safe(getattr(user, "full_name", ""))
    designation = _safe(getattr(user, "designation", ""))
    role = getattr(getattr(user, "role", None), "value", "")
    role_label = _safe(role.replace("_", " ").title()) if role else ""
    details = [part for part in [designation, role_label] if part]
    return f"{full_name}<br/>{' - '.join(details)}" if details else full_name


def _visible_routes(routes: list[object]) -> list[object]:
    visible: list[object] = []
    seen_ids: set[int] = set()
    sorted_routes = sorted(routes, key=lambda route: getattr(route, "created_at", None))

    for route in sorted_routes:
        route_id = getattr(route, "id", None)
        if route_id in seen_ids:
            continue
        if route_id is not None:
            seen_ids.add(route_id)

        action = getattr(route, "action", None)
        if action is not None and getattr(action, "value", None) == "approved":
            if any(
                getattr(getattr(previous, "action", None), "value", None) == "approved"
                for previous in visible
            ):
                continue

        created_at = getattr(route, "created_at", None)
        is_rapid_duplicate = False
        for previous in visible:
            previous_at = getattr(previous, "created_at", None)
            if created_at is None or previous_at is None:
                continue
            if abs((created_at - previous_at).total_seconds()) > 10:
                continue
            if (
                getattr(previous, "action", None) == getattr(route, "action", None)
                and getattr(previous, "from_user_id", None) == getattr(route, "from_user_id", None)
                and getattr(previous, "to_user_id", None) == getattr(route, "to_user_id", None)
                and getattr(previous, "target_role", None) == getattr(route, "target_role", None)
                and (getattr(previous, "notes", None) or "") == (getattr(route, "notes", None) or "")
            ):
                is_rapid_duplicate = True
                break

        if not is_rapid_duplicate:
            visible.append(route)

    return visible


def _approval_pending_release(case: Case) -> bool:
    visible_routes = _visible_routes(case.routes)
    approved_route = next(
        (
            route
            for route in visible_routes
            if getattr(getattr(route, "action", None), "value", None) == "approved"
        ),
        None,
    )
    if approved_route is None:
        return False

    approved_at = getattr(approved_route, "created_at", None)
    if approved_at is None:
        return False

    has_later_forward_or_return = any(
        getattr(getattr(route, "action", None), "value", None) in {"forwarded", "returned"}
        and getattr(route, "created_at", approved_at) > approved_at
        for route in visible_routes
    )
    return (
        not has_later_forward_or_return
        and case.current_holder_id == getattr(approved_route, "to_user_id", None)
    )


def _case_status_label(case: Case) -> str:
    if _approval_pending_release(case):
        return "Pending Forward/Return After Approval"
    return case.status.value.replace("_", " ").title()


def _paragraphs(body: str) -> list[str]:
    raw = [part.strip() for part in body.replace("\r\n", "\n").split("\n\n")]
    return [part.replace("\n", " ") for part in raw if part]


def build_case_pdf(case: Case) -> bytes:
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        rightMargin=0.75 * inch,
        leftMargin=0.75 * inch,
        topMargin=0.7 * inch,
        bottomMargin=0.7 * inch,
        title=f"{case.reference_no} - {case.title}",
    )
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="CenterTitle", parent=styles["Title"], alignment=TA_CENTER))
    styles.add(ParagraphStyle(name="Right", parent=styles["Normal"], alignment=TA_RIGHT))
    styles.add(
        ParagraphStyle(
            name="NumberedBody",
            parent=styles["BodyText"],
            leading=16,
            spaceAfter=10,
        )
    )
    story = [
        Paragraph(_safe(case.title), styles["CenterTitle"]),
        Spacer(1, 8),
        Paragraph(_safe(case.department_description), styles["Normal"]),
        Spacer(1, 12),
        Table(
            [
                ["Reference", Paragraph(_safe(case.reference_no), styles["Normal"])],
                ["Date", case.document_date.strftime("%d %b %Y")],
                ["Subject", Paragraph(_safe(case.subject), styles["Normal"])],
                ["Status", _case_status_label(case)],
            ],
            colWidths=[1.3 * inch, 5.6 * inch],
        ),
        Spacer(1, 16),
    ]

    for idx, paragraph in enumerate(_paragraphs(case.body), start=1):
        story.append(
            Paragraph(f"<b>{idx}.</b>&nbsp;&nbsp;{_safe(paragraph)}", styles["NumberedBody"])
        )

    if case.attachments:
        story.extend([Spacer(1, 12), Paragraph("<b>Annexures / Flags</b>", styles["Heading3"])])
        rows = [["No.", "Title", "File"]]
        for attachment in case.attachments:
            rows.append(
                [
                    Paragraph(_safe(attachment.annexure_no), styles["Normal"]),
                    Paragraph(_safe(attachment.title), styles["Normal"]),
                    Paragraph(_safe(attachment.original_filename), styles["Normal"]),
                ]
            )
        table = Table(rows, colWidths=[0.9 * inch, 3.0 * inch, 3.0 * inch])
        table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2f7")),
                    ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#cbd5e1")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("PADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        story.append(table)

    initiator = case.initiator
    contact = f"<br/>{_safe(initiator.contact_office)}" if initiator.contact_office else ""
    story.extend(
        [
            Spacer(1, 42),
            Paragraph(
                (
                    f"<b>{_safe(initiator.full_name)}</b><br/>"
                    f"{_safe(initiator.designation)}<br/>"
                    f"{_safe(initiator.department)}<br/>"
                    f"{_safe(initiator.office_lab)}{contact}"
                ),
                styles["Right"],
            ),
        ]
    )

    if case.comments:
        story.extend([PageBreak(), Paragraph("Comments", styles["Heading2"])])
        for comment in case.comments:
            story.append(
                Paragraph(
                    (
                        f"<b>{_safe(comment.author.full_name)}</b> "
                        f"({_safe(comment.author.designation)}) - "
                        f"{comment.created_at.strftime('%d %b %Y %H:%M')}"
                    ),
                    styles["Normal"],
                )
            )
            story.append(Paragraph(_safe(comment.body), styles["BodyText"]))
            story.append(Spacer(1, 10))

    visible_routes = _visible_routes(case.routes)
    if visible_routes:
        story.extend([Spacer(1, 8), Paragraph("Movement History", styles["Heading2"])])
        rows = [["Date", "Action", "From", "To", "Notes"]]
        for route in visible_routes:
            rows.append(
                [
                    route.created_at.strftime("%d %b %Y %H:%M"),
                    route.action.value.title(),
                    Paragraph(_user_label(route.from_user), styles["Normal"]),
                    Paragraph(_user_label(route.to_user), styles["Normal"]),
                    Paragraph(_safe(route.notes or "-"), styles["Normal"]),
                ]
            )
        table = Table(
            rows,
            colWidths=[1.2 * inch, 0.85 * inch, 1.65 * inch, 1.65 * inch, 1.55 * inch],
        )
        table.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2f7")),
                    ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#cbd5e1")),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("FONTSIZE", (0, 0), (-1, -1), 8),
                    ("PADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(table)

    doc.build(story)
    return buffer.getvalue()


def _image_to_pdf(path: Path) -> bytes:
    image = Image.open(path).convert("RGB")
    buffer = BytesIO()
    image.save(buffer, format="PDF")
    return buffer.getvalue()


def build_case_packet_pdf(case: Case, storage_dir: Path) -> bytes:
    writer = PdfWriter()
    base_reader = PdfReader(BytesIO(build_case_pdf(case)))
    for page in base_reader.pages:
        writer.add_page(page)

    for attachment in case.attachments:
        path = attachment_path(storage_dir, attachment)
        if not path.exists():
            continue
        if attachment.content_type == "application/pdf":
            reader = PdfReader(str(path))
        elif attachment.content_type in {"image/png", "image/jpeg"}:
            reader = PdfReader(BytesIO(_image_to_pdf(path)))
        else:
            continue
        for page in reader.pages:
            writer.add_page(page)

    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def attachment_path(storage_dir: Path, attachment: Attachment) -> Path:
    return storage_dir / "cases" / str(attachment.case_id) / attachment.stored_filename
