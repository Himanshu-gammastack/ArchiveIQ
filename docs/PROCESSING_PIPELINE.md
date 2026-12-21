# ArchiveIQ — Project Processing Pipeline

## 1. Overview

The ArchiveIQ processing pipeline converts uploaded architectural project files into structured project information and semantic embeddings.

A project can contain multiple files, potentially belonging to different formats. Instead of analyzing each file as an independent project, ArchiveIQ extracts information from all files and builds one consolidated input for project-level analysis.

The pipeline uses:

- Supabase Storage for original file storage.
- PGMQ for background job management.
- TypeScript extractors for file-specific extraction.
- Google Gemini for project-level analysis.
- BGE-M3 for semantic embedding generation.
- Supabase PostgreSQL for persistence.

## 2. End-to-End Pipeline

```mermaid
flowchart TD
    A[Project Created] --> B[Upload Project Files]
    B --> C[Store Original Files in Supabase]
    C --> D[Create Processing Job]
    D --> E[PGMQ project_processing]
    E --> F[Worker Reads Job]
    F --> G[Validate Job and Acquire Lock]
    G --> H[Fetch Project and Files]
    H --> I[Download Files Temporarily]
    I --> J[Format-Specific Extraction]
    J --> K[Build Consolidated Analysis Input]
    K --> L[Gemini Project Analysis]
    L --> M[Normalize Analysis]
    M --> N[BGE-M3 Embedding]
    N --> O[Save project_data]
    O --> P[Mark Project Completed]
    P --> Q[Acknowledge Queue Message]
    Q --> R[Clean Temporary Files]
```

## 3. Upload and Queue Creation

### 3.1 Project Upload

An authenticated user uploads project files through the Next.js application.

Original files are stored in the private Supabase Storage bucket:

```text
archiveiq-projects
```

Files are stored under the project's storage path.

The `projects` record contains the `storage_path` value used by the worker to locate the uploaded files.

### 3.2 Queue Message

After the project is ready for processing, a job is placed into the PGMQ queue:

```text
project_processing
```

The worker expects the following message structure:

```json
{
  "project_id": "<project-uuid>",
  "job_type": "process_project"
}
```

The message is validated before processing begins.

## 4. Worker Execution

The worker entry point is:

```text
workers/process-project.ts
```

It can be executed using:

```bash
npx tsx workers/process-project.ts
```

The worker continuously polls the queue and processes one message at a time.

### 4.1 Queue Message Retrieval

The worker reads from:

```sql
pgmq.read('project_processing', 900, 1)
```

The visibility timeout is 900 seconds, and the worker requests one message.
While processing, the worker renews the message visibility every five minutes.

The delivery count is used to track how many times the message has been received.

The current maximum attempt setting in the worker is:

```text
MAX_ATTEMPTS = 3
```

The complete retry and archival behavior should be understood from the remainder of the worker implementation and queue configuration. A delivery count alone does not guarantee that a message is automatically archived.

### 4.2 Message Validation

The worker validates:

- The message ID.
- The delivery count.
- The project ID.
- The job type.

Invalid messages are treated as processing errors.

### 4.3 Concurrent Processing Protection

The worker uses a PostgreSQL advisory lock based on the project ID.

This prevents two worker executions from processing the same project simultaneously.

If another worker already holds the lock, the duplicate job is acknowledged and skipped.

### 4.4 Completed Project Check

Before processing, the worker fetches the project record.

If the project already has:

```text
processing_status = completed
```

the worker skips processing and acknowledges the duplicate job.

Otherwise, it marks the project as:

```text
processing_status = processing
```

## 5. File Download

The worker lists files in the project's Storage path and downloads them to a temporary local directory.

The Storage listing is paginated, with a page size of 100 files.

Temporary files are used for extraction and analysis.

Original files remain in Supabase Storage.

The temporary directory is removed during worker cleanup.

Relevant implementation:

```text
workers/lib/download-project-files.ts
```

## 6. File Extraction

Each file is processed using a format-specific extractor.

Main extraction modules:

```text
workers/extractors/
├── dxf-extractor.ts
├── gltf-extractor.ts
├── ifc-extractor.ts
├── image-extractor.ts
├── obj-extractor.ts
├── pdf-extractor.ts
├── step-extractor.ts
└── stl-extractor.ts
```

The extraction coordinator is:

```text
workers/lib/extract-project-files.ts
```

### 6.1 PDF

PDF processing extracts embedded text and renders pages to images.

The extracted text and rendered page images are provided to Gemini.

The original PDF is not sent directly to Gemini.

OCR is not currently part of the implemented PDF extraction strategy. Scanned content that has no embedded text may therefore require future OCR support.

### 6.2 Images

Supported image formats:

- PNG
- JPG
- JPEG
- WebP

The original image is passed to Gemini directly.

No additional image normalization or transformation is performed in the image extraction path.

### 6.3 DXF

DXF processing extracts available drawing text and metadata and renders the drawing into images.

Gemini receives the extracted information and rendered drawing images, rather than the original DXF file.

### 6.4 GLB and GLTF

3D model processing extracts available model information and produces visual representations.

The analysis input uses extracted information and rendered images rather than sending the original model file as a generic document.

### 6.5 OBJ

OBJ processing extracts available geometry and model information and creates visual representations for analysis.

### 6.6 STL

STL processing extracts available geometry and model information and creates visual representations for analysis.

### 6.7 IFC

IFC processing extracts available BIM information, metadata, and relevant visual representations.

### 6.8 STEP and STP

STEP processing extracts available engineering model information and produces visual representations for analysis.

### 6.9 Unsupported Formats

The following formats are not currently implemented:

- DWG
- FBX
- DGN

They must not be treated as supported upload-processing formats until their extractors are implemented and tested.

## 7. Consolidated Project Analysis Input

After extraction, ArchiveIQ combines the results from all uploaded files into one project-level analysis input.

Implementation:

```text
workers/lib/build-project-analysis-input.ts
```

The builder receives:

- The project record.
- Downloaded project file information.
- Extraction results.

Its purpose is to consolidate the available information so Gemini can analyze the project as a whole.

This allows information from different files to contribute to one project analysis.

For example, a PDF may contain textual specifications, while a 3D model may provide geometry and visual context.

## 8. Gemini Project Analysis

Implementation:

```text
workers/lib/gemini-project-analyzer.ts
```

The consolidated analysis input is sent to Google Gemini.

Gemini generates two main outputs:

### 8.1 Structured Parameters

The `parameters` object stores extracted project characteristics.

It is used by the structured project search system.

The exact JSON structure is defined by the analyzer's output schema and normalization logic.

### 8.2 Design Description

The `design_description` field stores a natural-language description of the architectural project.

It captures the project's design characteristics and semantic information for natural-language discovery.

### 8.3 Analysis Normalization

Implementation:

```text
workers/lib/normalize-project-analysis.ts
```

Normalization ensures the AI-generated output conforms to the expected application structure before it is stored or embedded.

The exact validation and fallback rules should be maintained alongside this implementation.

## 9. Embedding Generation

Implementation:

```text
workers/lib/embedding.ts
```

ArchiveIQ uses the following embedding model:

```text
Model: onnx-community/bge-m3-ONNX
Runtime: Hugging Face Transformers.js
Dimensions: 1024
Pooling: CLS
Normalization: Enabled
Quantization: q8
```

The worker generates one project-level embedding from the normalized project analysis.

The embedding represents the project's design description for semantic search.

The current implementation does not generate a separate embedding for every uploaded file.

## 10. Database Persistence

After analysis and embedding generation, the worker updates the `project_data` record.

Fields updated:

| Field | Value |
|---|---|
| `parameters` | Gemini-generated structured parameters |
| `design_description` | Consolidated project design description |
| `embedding` | BGE-M3 vector or NULL if no embedding is available |

The worker associates the record with the current project using `project_id`.

The project is marked completed only after the analysis has been successfully persisted.

## 11. Error Handling and Retry Behavior

The worker uses queue delivery counts and a maximum attempt setting.

Important safeguards include:

- Queue message validation.
- Project-level advisory locking.
- Skipping already completed projects.
- Avoiding premature queue acknowledgement.
- Updating project processing status.
- Temporary directory cleanup.

The queue message should only be acknowledged after successful processing and persistence.

A failed job must remain available for retry according to the configured PGMQ visibility timeout and queue policy.

The exact final failure-state update and message archival behavior should remain consistent with the current worker implementation.

## 12. Queue Acknowledgement

The worker acknowledges a processed message through:

```sql
pgmq.delete('project_processing', message_id)
```

Acknowledgement removes the message from the active queue after successful processing.

Messages for already completed projects are acknowledged. If another worker
holds the project lock, the duplicate read is left in the queue for that worker.

## 13. Temporary File Cleanup

The worker uses a temporary directory for downloaded files and extraction artifacts.

The directory is removed during cleanup using Node.js filesystem operations.

This prevents temporary processing data from accumulating on the worker machine.

## 14. Processing Status Lifecycle

The primary processing statuses used by the worker include:

| Status | Meaning |
|---|---|
| `pending` | Project is waiting to be processed |
| `processing` | Worker is currently processing the project |
| `completed` | Analysis and persistence completed successfully |

A failure status may also be used by the worker's error-handling path. Verify the exact failure-state implementation before treating its behavior as a permanent contract.

## 15. Running the Worker

Install dependencies:

```bash
npm install
```

Ensure `.env.local` contains:

```env
DATABASE_URL=
NEXT_PUBLIC_SUPABASE_URL=
SUPABASE_SECRET_KEY=
GEMINI_API_KEY=
```

Execute the worker:

```bash
npx tsx workers/process-project.ts
```

Inspect pending queue messages:

```bash
npx tsx workers/read-queue.ts
```

The processor currently handles one job per invocation. A scheduler or external job runner can invoke it periodically.

## 16. Important Design Decisions

- Original files remain stored in Supabase Storage.
- Extraction is format-specific.
- All project files contribute to one consolidated analysis.
- Gemini produces project-level structured information.
- One semantic embedding represents the project.
- BGE-M3 runs locally in the worker.
- PostgreSQL stores the structured analysis and vector.
- Advisory locks prevent duplicate concurrent processing of the same project.
- Queue messages are acknowledged after successful persistence.

## 17. Future Improvements

Potential future improvements include:

- OCR for scanned PDF pages.
- DWG, FBX, and DGN support.
- More robust retry and dead-letter handling.
- Continuous worker execution.
- Processing progress reporting.
- Better extraction observability.
- Automated tests for each file extractor.
- Analysis quality evaluation using representative architectural projects.