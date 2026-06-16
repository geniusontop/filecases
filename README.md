# FileCases - Digital Case Management, Routing, and Approval Workflow System for Offices and Organizations

FileCases is a Dockerized case and file-management system for offices, labs, departments, and directorates that need a clean way to initiate, route, recommend, approve, return, print, and archive official case documents.

It is built with a responsive React frontend, a FastAPI backend, PostgreSQL, and Docker Compose. The system is designed for practical office workflows where a document moves between an initiator, recommending authority, approving authority, and other users while preserving comments, annexures, movement history, and printable PDF records.

## What It Solves

Many offices still move requests through loose email chains, handwritten notes, shared folders, or disconnected PDF files. FileCases gives that process one controlled workspace:

- Users sign up with designation, department/Dte, lab/office, and contact details.
- Admin approves accounts before users can log in.
- Initiators create official case documents with title, date, subject, and numbered body paragraphs.
- Users attach annexures/flags and reference them in the case body.
- Files can be routed to normal users, recommending authorities, or approving authorities.
- Recommenders and approvers can see what is pending with them.
- Approval is recorded, but the file remains pending until it is forwarded or returned.
- Full case packets, including attachments, can be generated as PDFs.
- Admin can manage approved users and delete case files when needed.

## Key Features

- **Role-based workflow:** normal user, recommending authority, approving authority, and admin.
- **Admin approval for signup:** no user can log in until approved.
- **Official document editor:** title, department/division/lab, date, subject, and body.
- **Automatic paragraph numbering:** body paragraphs are displayed and exported with numbering for official forwarding.
- **Live document preview:** users can see the document layout while entering content.
- **Forwarding and return workflow:** current holder can route the case to the next authority/user.
- **Recommendation and approval visibility:** dashboard counters show pending recommendation, recommended, pending approval, approved, and action required.
- **Pending after approval:** an approved file still appears as pending until the approving authority forwards or returns it.
- **Comments:** initiator and authorities can view and add comments.
- **Annexures / flags:** attach PDF, PNG, JPG, or JPEG files with annexure numbers.
- **PDF export:** print the document alone or the full case packet with attachments.
- **Movement history:** shows who moved the case, with designation and role.
- **Admin console:** approve/reject signups, view approved users, delete users when not linked to case history, and delete case files at any level.
- **Password recovery:** admin can reset a user password to `default@123`; users can change their own password from Account Settings.
- **Dockerized deployment:** one command starts frontend, backend, and database.

## Technology Stack

- **Frontend:** React, TypeScript, Vite, Lucide icons
- **Backend:** FastAPI, SQLAlchemy, Pydantic
- **Database:** PostgreSQL
- **PDF generation:** ReportLab, pypdf, Pillow
- **Deployment:** Docker Compose

## Quick Start

### 1. Clone the Repository

```bash
git clone https://github.com/geniusontop/filecases.git
cd filecases
```

### 2. Create Environment File

```bash
cp .env.example .env
```

You can run with the default values for local testing. For real deployment, change at least:

```env
SECRET_KEY=replace-with-a-long-random-secret
ADMIN_PASSWORD=change-this-password
POSTGRES_PASSWORD=change-this-database-password
```

### 3. Start the App

```bash
docker compose up --build
```

Open:

```text
http://localhost:5173
```

Backend API docs:

```text
http://localhost:8000/docs
```

## Default Admin Login

The first administrator is seeded automatically from `.env`.

Default local credentials:

```text
Email:    admin@filecases.local
Password: Admin12345!
```

Change these in `.env` before sharing or deploying the app.

## User Workflow

### 1. Signup

A user signs up with:

- full name
- email
- password
- requested role
- designation
- department/Dte
- division/lab/office
- optional office contact

### 2. Admin Approval

Admin reviews pending signups in the Admin Console and approves or rejects them.

### 3. Case Initiation

An approved user can initiate a case/request/application by entering:

- document title
- department/Dte/division/lab description
- date
- subject
- body text

Each paragraph in the body is automatically numbered in the preview and PDF.

### 4. Annexures / Flags

The initiator can attach supporting documents with proper annexure numbers, such as:

```text
Annexure-A
Flag-1
Appendix-2
```

Supported attachment types:

- PDF
- PNG
- JPG/JPEG

### 5. Routing

The current holder can forward the case to:

- normal user
- recommending authority
- approving authority

When a role is selected, only approved users with that role are shown.

### 6. Recommendation and Approval

Recommending and approving authorities see clear counters for files needing their attention.

If a case is approved, it does not disappear as “complete” immediately. It remains pending with the approving authority until it is forwarded or returned.

### 7. Printing / PDF

Users can generate:

- document PDF
- full case packet PDF with attachments

### 8. Password Change

Every logged-in user can open **Account** from the sidebar and change their own password by entering the current password and a new password.

## Workflow States

FileCases uses user-friendly workflow states in the UI:

- **Needs My Action:** file is currently with you.
- **Awaiting Recommendation:** file is with a recommending authority and not yet recommended.
- **Recommended:** recommendation has been recorded, approval is still pending.
- **Awaiting Approval:** file is with an approving authority.
- **Pending Forward/Return:** approval has been recorded, but the approver still needs to forward or return the file.
- **Returned With Approval:** approved case has been returned to the initiator.
- **Approved:** approval has been recorded and the case has been forwarded/returned after approval.

## Admin Capabilities

Admin can:

- approve pending signup requests
- reject pending signup requests
- view approved users
- reset approved user passwords to `default@123`
- delete approved users if they are not linked to case history
- delete any case file at any workflow level
- view all cases

User deletion is blocked if the user is referenced in case history. This protects movement history, comments, and audit trails from becoming broken.

When an admin resets a user password, the user should log in with:

```text
default@123
```

After login, the user should immediately change the password from **Account**.

## Configuration

Configuration is controlled through `.env`.

| Variable | Purpose | Default |
| --- | --- | --- |
| `POSTGRES_DB` | PostgreSQL database name | `filecases` |
| `POSTGRES_USER` | PostgreSQL username | `filecases` |
| `POSTGRES_PASSWORD` | PostgreSQL password | `filecases` |
| `POSTGRES_PORT` | Host database port | `5432` |
| `BACKEND_PORT` | Host backend port | `8000` |
| `FRONTEND_PORT` | Host frontend port | `5173` |
| `VITE_API_URL` | API URL used by frontend | `http://localhost:8000` |
| `CORS_ORIGINS` | Allowed frontend origins | `http://localhost:5173,http://127.0.0.1:5173` |
| `SECRET_KEY` | JWT signing key | change this |
| `MAX_UPLOAD_MB` | Attachment size limit | `20` |
| `ADMIN_EMAIL` | Seeded admin email | `admin@filecases.local` |
| `ADMIN_PASSWORD` | Seeded admin password | `Admin12345!` |
| `ADMIN_NAME` | Seeded admin name | `System Administrator` |

## Useful Commands

Start:

```bash
docker compose up --build
```

Start in background:

```bash
docker compose up --build -d
```

Stop:

```bash
docker compose down
```

View logs:

```bash
docker compose logs -f
```

Reset all database and uploaded files:

```bash
docker compose down -v --remove-orphans
docker compose up --build
```

This removes all users, cases, comments, movement history, annexures, and uploaded files. The admin account is recreated on startup.

## Development

Run backend checks:

```bash
cd backend
python -m compileall app
```

Run frontend build:

```bash
cd frontend
npm install
npm run build
```

Validate Compose file:

```bash
docker compose config --quiet
```

## Slow Network Build Notes

The backend Dockerfile uses binary Python wheels, a pip download cache, longer timeouts, and retries. If PyPI is slow and a package download times out, run the same command again:

```bash
docker compose up --build
```

Completed downloads are cached by Docker BuildKit, so retries should continue with less repeated work.

## Data and Storage

Docker Compose creates two named volumes:

- `postgres-data`: PostgreSQL database
- `backend-storage`: uploaded annexure files

These volumes are preserved when running `docker compose down`. Use `docker compose down -v` only when you intentionally want to delete all data.

## Security Notes

For production use:

- Change `SECRET_KEY`.
- Change `ADMIN_PASSWORD`.
- Change `POSTGRES_PASSWORD`.
- Use HTTPS through a reverse proxy.
- Restrict server access and database ports.
- Review backup and retention policies.
- Keep Docker images and Python/Node dependencies updated.

## Project Structure

```text
.
├── backend/
│   ├── app/
│   │   ├── main.py          # FastAPI routes and workflow actions
│   │   ├── models.py        # SQLAlchemy database models
│   │   ├── schemas.py       # API schemas and validation
│   │   ├── pdf.py           # PDF generation
│   │   ├── security.py      # Password hashing and JWT helpers
│   │   └── database.py      # Database session setup
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx          # Main React app and workflow UI
│   │   ├── api.ts           # API client
│   │   ├── types.ts         # Shared frontend types
│   │   └── styles.css       # Responsive UI styles
│   ├── Dockerfile
│   └── package.json
├── docker-compose.yml
├── .env.example
└── README.md
```

## License

This project is released under the MIT License. Anyone can use, copy, modify, and distribute it freely, including for personal, organizational, educational, or commercial use.

See [LICENSE](LICENSE) for details.
