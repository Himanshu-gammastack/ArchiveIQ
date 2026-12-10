# ArchiveIQ

**AI-powered architectural project analysis and discovery platform.**

ArchiveIQ helps architects and project teams upload architectural project files, automatically analyze their contents using AI, extract structured project information, and discover relevant projects through structured filters and natural-language search.

## Features

- **Project management:** Create and manage architectural projects.
- **Role-based access:** Separate Admin and Architect experiences.
- **Multi-format uploads:** Upload architectural documents, images, CAD drawings, and 3D models.
- **AI-powered analysis:** Analyze all uploaded files belonging to a project and generate consolidated project information using Google Gemini.
- **Structured data extraction:** Extract project parameters and design descriptions.
- **Semantic embeddings:** Generate vector embeddings using BGE-M3.
- **Project discovery:** Search projects using structured filters or natural-language queries.
- **Supabase integration:** Authentication, PostgreSQL database, and private file storage.

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend and application | Next.js 16, React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Authentication | Supabase Auth |
| Database | Supabase PostgreSQL |
| File storage | Supabase Storage |
| AI project analysis | Google Gemini |
| Embedding model | BGE-M3 (`onnx-community/bge-m3-ONNX`) |
| Vector search | PostgreSQL with pgvector |
| Background processing | TypeScript worker with `tsx` |
| Database connectivity | `pg` |

## Supported File Formats

ArchiveIQ currently includes extractors for the following formats:

| Category | Supported formats |
|---|---|
| Documents | PDF |
| Images | PNG, JPG, JPEG, WebP |
| CAD drawings | DXF |
| 3D models | GLB, GLTF, OBJ, STL |
| BIM models | IFC |
| Engineering models | STEP, STP |

**Note:** DWG, FBX, and DGN are not currently implemented.

## Architecture Overview

ArchiveIQ has two main execution components:

1. **Next.js application:** Handles authentication, user interfaces, project management, uploads, and project search.
2. **Background worker:** Processes uploaded project files, extracts relevant information, performs AI analysis, generates embeddings, and saves the results.

### Project Processing Pipeline

1. An Admin or Architect uploads project files.
2. Original files are stored in the private Supabase Storage bucket `archiveiq-projects`.
3. A processing job is placed in the PostgreSQL `project_processing` queue.
4. The worker reads a queued job and downloads the project's uploaded files.
5. Format-specific extractors extract text, metadata, geometry information, or rendered images as applicable.
6. The extracted information and relevant visual representations are consolidated into one project analysis input.
7. Google Gemini analyzes the project and generates structured parameters and a design description.
8. BGE-M3 generates a semantic embedding from the project analysis.
9. The structured analysis and embedding are saved in the `project_data` table.
10. The project processing status is updated after successful processing.

### Search Pipeline

ArchiveIQ supports two project discovery approaches:

- **Structured search:** Users specify project requirements through available filters.
- **Natural-language search:** Users describe what they are looking for in natural language. The query is interpreted into structured filters and a semantic search query.

Structured filters are applied against project metadata. Semantic search uses vector similarity to identify projects with relevant design descriptions.

## Project Structure

```text
archiveiq/
├── app/
│   ├── admin/
│   ├── architect/
│   ├── login/
│   ├── set-password/
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx
│
├── components/
│   ├── admin/
│   ├── architect/
│   ├── theme-provider.tsx
│   └── theme-toggle.tsx
│
├── lib/
│   ├── search/
│   │   └── query-parser.ts
│   ├── supabase/
│   │   ├── admin.ts
│   │   ├── client.ts
│   │   ├── proxy.ts
│   │   └── server.ts
│   └── auth.ts
│
├── workers/
│   ├── extractors/
│   │   ├── dxf-extractor.ts
│   │   ├── gltf-extractor.ts
│   │   ├── ifc-extractor.ts
│   │   ├── image-extractor.ts
│   │   ├── obj-extractor.ts
│   │   ├── pdf-extractor.ts
│   │   ├── step-extractor.ts
│   │   └── stl-extractor.ts
│   │
│   ├── lib/
│   │   ├── build-project-analysis-input.ts
│   │   ├── download-project-files.ts
│   │   ├── embedding.ts
│   │   ├── extract-project-files.ts
│   │   ├── file-types.ts
│   │   ├── gemini-project-analyzer.ts
│   │   └── normalize-project-analysis.ts
│   │
│   ├── types/
│   ├── process-project.ts
│   └── read-queue.ts
│
├── public/
├── .env.local
├── package.json
├── package-lock.json
├── proxy.ts
└── README.md
```

## Prerequisites

Before running ArchiveIQ, make sure you have:

- Node.js 20.9 or newer.
- npm.
- A Supabase project.
- A Google Gemini API key.
- Access to the Supabase PostgreSQL database.
- The required Supabase database extensions, tables, functions, queue, and storage configuration.

## Installation and Setup

### 1. Clone the repository

```bash
git clone <repository-url>
cd archiveiq
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env.local` file in the project root.

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=

# PostgreSQL connection
DATABASE_URL=

# Google Gemini
GEMINI_API_KEY=

# Application URL
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

Fill in the values from your Supabase project and Google AI Studio.

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key used by the application |
| `SUPABASE_SECRET_KEY` | Server-side Supabase administrative access |
| `DATABASE_URL` | PostgreSQL connection string used by the worker |
| `GEMINI_API_KEY` | Google Gemini API authentication |
| `NEXT_PUBLIC_SITE_URL` | Application base URL |

**Security requirements:**

- Never commit `.env.local` to Git.
- Never expose `SUPABASE_SECRET_KEY`, `DATABASE_URL`, or `GEMINI_API_KEY` in browser-side code.
- Do not prefix secret variables with `NEXT_PUBLIC_`.
- Use appropriate production credentials and access restrictions when deploying.

### 4. Configure Supabase

Before using the application, configure the Supabase project.

The required setup includes:

- Authentication configuration.
- Database tables and relationships.
- Row Level Security (RLS) policies.
- Private Storage bucket named `archiveiq-projects`.
- Storage access policies.
- PostgreSQL vector extension and vector search configuration.
- `project_processing` queue and required database functions.

Refer to the database, storage, and architecture documentation in the `docs/` directory for the complete configuration.

### 5. Start the application

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

### 6. Run the background worker

The worker uses the root project's dependencies and reads environment variables from `.env.local`.

Run the project processor:

```bash
npx tsx workers/process-project.ts
```

The processor checks the `project_processing` queue and processes one available job per execution.

To check the queue independently:

```bash
npx tsx workers/read-queue.ts
```

The queue reader is intended for checking pending jobs; it does not process or acknowledge them.

**Important:** The processor is currently a single-job execution, not a continuously running worker. Run it again when another job needs processing, or configure an external scheduler to invoke it periodically.

## Available Commands

| Command | Description |
|---|---|
| `npm install` | Install project dependencies |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint |
| `npx tsx workers/process-project.ts` | Process one queued project |
| `npx tsx workers/read-queue.ts` | Check the processing queue |

## Search Capabilities

ArchiveIQ provides two ways to discover architectural projects.

### Structured Search

Users can specify project requirements using available filters, such as:

- Number of bedrooms.
- Number of toilets.
- Number of floors.
- Built-up area.
- Plot dimensions.
- Parking requirements.
- Vastu compliance.

Supported comparison operations include equality, less than, less than or equal to, greater than, greater than or equal to, and range-based filtering, where supported by the search implementation.

### Natural-Language Search

Users can describe their requirements in plain language.

For example:

> Find a north-facing two-bedroom house with parking and a built-up area below 1000 sq ft.

The query parser converts the request into structured filters and a semantic query. The search system combines metadata filtering with vector similarity to retrieve relevant projects.

## AI and Embedding Models

### Project Analysis

Google Gemini is used to analyze the consolidated information from the uploaded project files and produce structured project data.

### Semantic Embeddings

ArchiveIQ uses BGE-M3 through Hugging Face Transformers.js:

```text
Model: onnx-community/bge-m3-ONNX
Embedding dimensions: 1024
```

Embeddings are generated locally by the worker and stored for semantic project discovery.

## Current Limitations

- DWG, FBX, and DGN processing are not currently implemented.
- The background worker processes one queued job per execution.
- OCR is not currently part of the PDF extraction pipeline.
- AI analysis quality depends on the information available in uploaded files and their visual representations.
- Production deployment requires appropriate database, storage, authentication, and worker configuration.

**ArchiveIQ** — Intelligent architectural project analysis and discovery.