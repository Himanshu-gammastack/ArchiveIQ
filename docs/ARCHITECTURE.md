# ArchiveIQ — System Architecture

## 1. Overview

ArchiveIQ is an AI-powered architectural project analysis and discovery platform.

It allows administrators and architects to manage architectural projects, upload project-related files, automatically analyze those files, and search for relevant projects using structured requirements or natural-language queries.

The system combines:

- Next.js for the web application.
- Supabase for authentication, database, and file storage.
- PostgreSQL for structured project data and search operations.
- PGMQ for background processing jobs.
- Google Gemini for project analysis and natural-language query interpretation.
- BGE-M3 for semantic embeddings.
- pgvector for vector similarity search.

## 2. High-Level Architecture

```mermaid
flowchart TD
    U[Admin / Architect] --> WEB[Next.js Application]

    WEB --> AUTH[Supabase Auth]
    WEB --> DB[(Supabase PostgreSQL)]
    WEB --> STORAGE[Supabase Storage]

    DB --> QUEUE[PGMQ project_processing Queue]

    QUEUE --> WORKER[TypeScript Background Worker]
    STORAGE --> WORKER

    WORKER --> EXTRACT[File Extraction Layer]
    EXTRACT --> INPUT[Project Analysis Input Builder]
    INPUT --> GEMINI[Google Gemini]

    GEMINI --> NORMALIZE[Analysis Normalization]
    NORMALIZE --> EMBED[BGE-M3 Embedding]
    EMBED --> PD[(project_data)]

    WEB --> SEARCH[Search API]
    SEARCH --> PARSER[Query Parser]
    PARSER --> DB
    DB --> VECTOR[pgvector Similarity Search]
    VECTOR --> SEARCH
    SEARCH --> WEB
```

## 3. Technology Stack

| Component | Technology |
|---|---|
| Frontend | Next.js 16 |
| UI | React 19 |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Authentication | Supabase Auth |
| Database | Supabase PostgreSQL |
| Storage | Supabase Storage |
| Background queue | PGMQ |
| Database connectivity | `pg` |
| AI analysis | Google Gemini |
| Query interpretation | Google Gemini |
| Embeddings | BGE-M3 |
| Embedding runtime | Hugging Face Transformers.js |
| Vector search | pgvector |

## 4. Application Components

### 4.1 Next.js Application

The Next.js application is responsible for:

- User authentication and session management.
- Role-based access to Admin and Architect interfaces.
- Project creation and management.
- Project file uploads.
- Project search.
- Displaying project information and analysis results.

Important application directories:

```text
app/
├── admin/
├── architect/
├── login/
├── set-password/
└── api/

components/
├── admin/
└── architect/

lib/
├── auth.ts
├── search/
└── supabase/
```

### 4.2 Supabase Authentication

Supabase Auth handles user authentication.

The application distinguishes between Admin and Architect roles. Role information is used by the application to determine which areas and operations a user can access.

Supabase server-side and browser clients are initialized separately.

The administrative Supabase client is used for privileged operations and must never be exposed to browser code.

### 4.3 Supabase Database

PostgreSQL stores:

- Project records.
- Extracted project information.
- Structured project parameters.
- Design descriptions.
- Semantic embeddings.
- Queue-related processing information.

The application uses Supabase's JavaScript client for application-level database operations and the PostgreSQL `pg` client for direct database operations in the worker.

### 4.4 Supabase Storage

Uploaded project files are stored in a private Storage bucket:

```text
archiveiq-projects
```

Files are organized using each project's storage path.

The project record contains a `storage_path` value used by the worker to locate uploaded files.

Original uploaded files are preserved in Storage. The worker downloads files temporarily for processing and removes its temporary working directory after execution.

Private Storage access must be controlled through Storage policies and authenticated or privileged server-side operations.

### 4.5 Background Worker

The background worker is implemented in TypeScript and runs independently of the Next.js application.

Main entry points:

```text
workers/
├── process-project.ts
└── read-queue.ts
```

`process-project.ts`:

- Reads a job from PGMQ.
- Validates the queue message.
- Prevents concurrent processing of the same project using a PostgreSQL advisory lock.
- Downloads project files.
- Extracts file information.
- Builds a consolidated analysis input.
- Calls Gemini.
- Generates a BGE-M3 embedding.
- Saves analysis results.
- Updates project processing status.
- Acknowledges the queue message after successful processing.

The processor currently handles one available queue message per execution. It is not a permanently running worker loop.

`read-queue.ts` is a queue inspection utility. It reads a message but does not process or acknowledge it.

## 5. Database Design

This section describes the database objects confirmed by the current application implementation. It is not a replacement for the exact schema exported from Supabase.

### 5.1 `projects`

The `projects` table represents architectural projects.

Confirmed fields referenced by the application or worker:

| Column | Purpose |
|---|---|
| `id` | Project identifier |
| `name` | Project name |
| `storage_path` | Location of the project's uploaded files in Storage |
| `processing_status` | Current processing state |

The worker also reads the project record and uses its information when constructing the analysis input.

The complete column list, data types, defaults, constraints, and ownership fields must be verified against the live database schema.

### 5.2 `project_data`

The `project_data` table stores consolidated AI-generated information for a project.

Confirmed fields:

| Column | Purpose |
|---|---|
| `project_id` | Associated project identifier |
| `parameters` | Structured project parameters generated by analysis |
| `design_description` | Consolidated natural-language design description |
| `embedding` | Semantic vector representation |

The worker updates these fields after successful project analysis.

The embedding is generated using BGE-M3 and has 1024 dimensions.

The exact vector column declaration and constraints should be verified against the live database.

### 5.3 Relationships

The logical relationship is:

```mermaid
erDiagram
    PROJECTS ||--o| PROJECT_DATA : has
    PROJECTS {
        uuid id
        text name
        text storage_path
        text processing_status
    }
    PROJECT_DATA {
        uuid project_id
        jsonb parameters
        text design_description
        vector embedding
    }
```

This diagram represents the application relationship. Verify the actual foreign-key constraint and cardinality in Supabase before using it as a migration specification.

### 5.4 Authentication and User Profiles

Supabase Auth maintains authentication identities.

The application also uses role information to distinguish Admin and Architect users. The exact profile table name, columns, and relationship to `auth.users` should be taken from the current Supabase schema.

Do not assume that a user role is determined solely by a client-side value. Role checks and privileged operations must be enforced server-side.

### 5.5 Processing Queue

ArchiveIQ uses a PGMQ queue named:

```text
project_processing
```

The queue stores background processing jobs.

A message contains the project identifier and job type. The worker validates the message before processing.

Expected message structure based on the worker:

```json
{
  "project_id": "<project-uuid>",
  "job_type": "process_project"
}
```

The queue is managed through the PGMQ extension. Its internal queue tables belong to the `pgmq` schema and should not be treated as ordinary application tables.

### 5.6 Search Database Function

The application uses a PostgreSQL function named:

```text
public.search_projects(...)
```

The function accepts structured search criteria, a query embedding, and pagination-related arguments.

It performs project metadata filtering and semantic similarity search.

The exact argument types, defaults, return columns, and implementation should be verified against the deployed function definition.

### 5.7 Database Extensions

The database uses:

- `pgvector` for vector storage and similarity operations.
- `pgmq` for message queue operations.

The vector search implementation uses cosine distance. The `extensions` schema qualification is important where the vector extension is installed in that schema.

Useful references:

- [Supabase Vector Columns](https://supabase.com/docs/guides/ai/vector-columns)
- [Supabase Queues](https://supabase.com/docs/guides/queues)

## 6. Row Level Security and Access Control

Supabase Row Level Security should restrict database access according to the application's ownership and role model.

The intended security responsibilities are:

| Area | Responsibility |
|---|---|
| Authentication | Verify the user's identity |
| Authorization | Verify Admin or Architect permissions |
| Project access | Restrict project operations to authorized users |
| Project data | Protect associated analysis records |
| Storage | Restrict access to private project files |
| Worker | Use server-side privileged credentials |

The exact policies must be documented from the deployed Supabase policies. This document intentionally does not invent policy expressions.

The Supabase service/secret key must only be used in trusted server-side code.

Reference: [Supabase Storage Access Control](https://supabase.com/docs/guides/storage/security/access-control).

## 7. Environment Configuration

Create `.env.local` in the project root.

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=

DATABASE_URL=

GEMINI_API_KEY=

NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

| Variable | Used for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Browser/server Supabase client configuration |
| `SUPABASE_SECRET_KEY` | Privileged server-side Supabase operations |
| `DATABASE_URL` | Direct PostgreSQL connection for the worker |
| `GEMINI_API_KEY` | Gemini API access |
| `NEXT_PUBLIC_SITE_URL` | Application base URL |

Never commit `.env.local` or expose server-side credentials to the browser.

## 8. Local Development

Install dependencies:

```bash
npm install
```

Start the Next.js application:

```bash
npm run dev
```

Run the project processing worker:

```bash
npx tsx workers/process-project.ts
```

Inspect the queue:

```bash
npx tsx workers/read-queue.ts
```

Run linting:

```bash
npm run lint
```

Build the application:

```bash
npm run build
```

## 9. Deployment Considerations

A production deployment requires:

1. A deployed Next.js application.
2. Configured Supabase Auth.
3. Correct database schema, extensions, functions, and RLS policies.
4. The private `archiveiq-projects` Storage bucket.
5. Correct Storage access policies.
6. The `project_processing` queue.
7. Secure environment variables.
8. A worker execution mechanism that periodically invokes the processor.
9. Monitoring for failed and repeatedly delivered jobs.

The worker must have access to the database, Storage, and Gemini API.

## 10. Important Implementation Notes

- Original project files are retained in Supabase Storage.
- Processing uses temporary local files.
- One consolidated analysis is generated per project.
- The current embedding implementation generates one project-level embedding, not one embedding per uploaded file.
- The embedding is generated locally using BGE-M3.
- The worker uses advisory locking to avoid simultaneous processing of the same project.
- Queue acknowledgement is performed after successful processing.
- The queue processor is currently a single-job execution.

## 11. External References

- [Next.js Documentation](https://nextjs.org/docs)
- [Supabase Documentation](https://supabase.com/docs)
- [Supabase Vector Columns](https://supabase.com/docs/guides/ai/vector-columns)
- [Supabase Queues](https://supabase.com/docs/guides/queues)
- [Google Gemini API](https://ai.google.dev/gemini-api/docs)
- [Transformers.js](https://huggingface.co/docs/transformers.js)
- [pgvector](https://github.com/pgvector/pgvector)