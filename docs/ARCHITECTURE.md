# ArchiveIQ — System Architecture

## 1. Overview

ArchiveIQ is an AI-powered architectural platform designed to help architects manage architectural projects, analyze design files, discover relevant projects, and generate architectural floor plans.

The system combines multimodal AI analysis, structured metadata extraction, vector-based semantic search, and AI-assisted architectural design generation.

ArchiveIQ consists of three major capabilities:

1. **Project Analysis and Management:** Upload, manage, and analyze architectural project files.
2. **Project Discovery:** Search and retrieve architectural projects using structured filters and natural-language queries.
3. **Design Generation:** Generate architectural floor plans from natural-language requirements, validate their geometry, and export them as editable DXF drawings.

The architecture uses a Next.js application for the main platform, a TypeScript background worker for project processing, Supabase for authentication, storage and database services, and a Python/FastAPI service for design generation.

---

## 2. High-Level Architecture

```mermaid
flowchart TB
    User[Admin / Architect]

    subgraph Application["ArchiveIQ Application"]
        Frontend["Next.js 16 / React 19"]
        Auth["Supabase Authentication"]
        ProjectManagement["Project Management"]
        SearchUI["Project Search Interface"]
        DesignUI["Design Generation Interface"]
    end

    subgraph Backend["Backend Services"]
        Worker["TypeScript Background Worker"]
        DesignAPI["Python FastAPI Design Service"]
    end

    subgraph AI["AI Processing"]
        Gemini["Google Gemini"]
        BGE["BGE-M3 Embedding Model"]
        Validator["Python Geometry Validation"]
        DXF["ezdxf Generator"]
    end

    subgraph Supabase["Supabase Infrastructure"]
        Storage["Supabase Storage"]
        Database["PostgreSQL"]
        Vector["pgvector"]
        Queue["PGMQ"]
    end

    User --> Frontend
    Frontend --> Auth
    Frontend --> ProjectManagement
    Frontend --> SearchUI
    Frontend --> DesignUI

    ProjectManagement --> Storage
    ProjectManagement --> Queue

    Queue --> Worker
    Worker --> Storage
    Worker --> Gemini
    Worker --> BGE
    Worker --> Database

    BGE --> Vector
    Database --> Vector

    SearchUI --> Database
    DesignUI --> DesignAPI

    DesignAPI --> Gemini
    DesignAPI --> Validator
    Validator --> DesignAPI
    DesignAPI --> DXF

    Frontend --> Database
```

### Main Components

| Component | Responsibility |
|---|---|
| Next.js application | User interface, authentication, project management, uploads, search and design-generation access |
| Supabase Auth | User authentication |
| Supabase Storage | Private storage of uploaded architectural files |
| PostgreSQL | Project metadata, user information and analysis results |
| pgvector | Vector storage and similarity search |
| PGMQ | Background project-processing queue |
| TypeScript worker | File extraction, AI analysis, embedding generation and persistence |
| Google Gemini | Project analysis and floor-plan generation |
| BGE-M3 | Semantic embedding generation |
| Python FastAPI service | Design-generation API |
| Python validation | Geometric and structural validation of generated layouts |
| ezdxf | DXF drawing generation |

---

## 3. Technology Stack

### 3.1 Main Application

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 |
| UI library | React 19 |
| Language | TypeScript |
| Styling | Tailwind CSS 4 |
| Authentication | Supabase Auth |
| Database | Supabase PostgreSQL |
| File storage | Supabase Storage |
| Background queue | PGMQ |
| Database connectivity | `pg` |

### 3.2 AI and Search

| Component | Technology |
|---|---|
| Project analysis | Google Gemini |
| Design generation | Google Gemini |
| Embedding model | BGE-M3 |
| Embedding runtime | Hugging Face Transformers.js |
| Embedding model identifier | `onnx-community/bge-m3-ONNX` |
| Embedding dimensions | 1024 |
| Vector database | PostgreSQL with pgvector |
| Query interpretation | Custom TypeScript query parser |

### 3.3 Design Generation Service

| Component | Technology |
|---|---|
| API framework | Python FastAPI |
| Language | Python |
| AI integration | Google GenAI SDK |
| Data modelling and validation | Pydantic |
| Geometric validation | Python validation logic |
| CAD generation | ezdxf |
| Vastu guidelines | Local `vastu.md` reference file |

---

# 4. Project Analysis and Management

## 4.1 Project Management

ArchiveIQ provides separate Admin and Architect experiences.

### Admin

Administrators can:

- Create and manage projects.
- Upload project files.
- Manage architect accounts.
- Access project management functionality.
- Monitor project-processing status.
- Use project discovery capabilities.

### Architect

Architects can:

- Browse available projects.
- Search projects using filters or natural language.
- View project details and extracted information.
- Download project files.
- Access the design-generation functionality.

The application uses Supabase Auth for authentication and role-based authorization to control access to application features.

## 4.2 File Upload and Storage

When a project is created, its associated files are uploaded to the private Supabase Storage bucket:

```text
archiveiq-projects
```

Files are organized using project-specific storage paths.

The original files remain in storage and are used by the background worker for processing and by authorized users for downloading.

### Supported File Formats

| Category | Formats |
|---|---|
| Documents | PDF |
| Images | PNG, JPG, JPEG, WebP |
| CAD drawings | DXF |
| 3D models | GLB, GLTF, OBJ, STL |
| BIM models | IFC |
| Engineering models | STEP, STP |

DWG, FBX and DGN are not currently implemented.

## 4.3 Background Processing Architecture

Project analysis is performed asynchronously using a TypeScript worker and the PostgreSQL-based PGMQ queue.

The application does not perform the complete file-processing workflow during the project-upload request.

Instead, it creates a queue message containing the project identifier and processing job information.

### Queue Message

```json
{
  "project_id": "project-uuid",
  "job_type": "process_project"
}
```

The queue name is:

```text
project_processing
```

### Worker Responsibilities

The worker performs the following operations:

1. Reads a project-processing message.
2. Validates the message.
3. Acquires a PostgreSQL advisory lock to prevent concurrent processing of the same project.
4. Retrieves the project information.
5. Downloads the project's uploaded files from Supabase Storage.
6. Identifies the file formats.
7. Runs the corresponding extractors.
8. Consolidates the extracted information and visual representations.
9. Sends the consolidated input to Gemini.
10. Normalizes and validates the generated project analysis.
11. Generates a BGE-M3 embedding.
12. Saves the analysis and embedding in PostgreSQL.
13. Updates the project-processing status.
14. Acknowledges the queue message after successful processing.

### Worker Execution

The worker currently processes one available queue job per execution.

```bash
npx tsx workers/process-project.ts
```

The queue inspection utility is separate:

```bash
npx tsx workers/read-queue.ts
```

The inspection utility reads queue information but does not process or acknowledge jobs.

---

# 5. File Extraction and Multimodal Processing

ArchiveIQ supports multiple architectural file formats. Each format has its own extraction strategy.

The objective is to extract useful information while preserving the visual context required for accurate architectural analysis.

## 5.1 PDF Processing

PDF files are processed using two operations:

1. Extract embedded text from the PDF.
2. Render PDF pages into images.

The extracted text and rendered page images are passed to Gemini.

The original PDF is not sent to Gemini.

OCR is not currently part of the PDF extraction pipeline.

## 5.2 Image Processing

Supported image files are passed directly to Gemini.

The original image is used without additional normalization or unnecessary processing.

## 5.3 CAD Processing

DXF files are processed to extract available drawing information, text and metadata.

The drawing is also rendered into visual representations.

The extracted information and rendered images are sent to Gemini instead of the original CAD file.

## 5.4 3D Model Processing

3D models are processed to extract available information such as:

- Model metadata.
- Geometry information.
- Object and mesh information.
- Relevant structural or spatial information.

The models are also rendered from multiple viewing angles to provide visual context.

The extracted information and rendered images are passed to Gemini.

## 5.5 BIM Processing

IFC files are processed using an IFC-specific extractor.

The extractor obtains available building information, entities and relevant metadata from the model.

The extracted information is consolidated with the other project files before analysis.

## 5.6 Engineering Model Processing

STEP and STP files are processed using the engineering-model extractor.

Available model information and rendered visual representations are used to provide context for project analysis.

## 5.7 Consolidated Project Analysis

All files belonging to a project are processed before the final AI analysis call.

The extracted text, metadata and relevant images are assembled into one consolidated input.

```mermaid
flowchart TD
    A[Project Files] --> B{File Type}

    B -->|PDF| C[Extract Text + Render Pages]
    B -->|Image| D[Use Original Image]
    B -->|DXF| E[Extract Drawing Data + Render]
    B -->|3D| F[Extract Model Data + Render Angles]
    B -->|IFC| G[Extract BIM Information]
    B -->|STEP/STP| H[Extract Engineering Data + Render]

    C --> I[Consolidate Project Input]
    D --> I
    E --> I
    F --> I
    G --> I
    H --> I

    I --> J[Single Gemini Project Analysis Call]
    J --> K[Structured Project Analysis]
    K --> L[BGE-M3 Embedding]
    L --> M[Save to PostgreSQL]
```

**Important design decision:** One project is analyzed through one consolidated Gemini analysis call, regardless of how many files belong to that project.

This allows Gemini to consider information across the complete project rather than independently analyzing each file and producing disconnected results.

---

# 6. AI Project Analysis

## 6.1 Gemini Analysis

Google Gemini receives the consolidated project input containing extracted information and visual representations.

It generates structured project information, including architectural parameters and a design description.

The analysis prompt follows these principles:

- Extract information from the uploaded project files.
- Prefer explicitly documented dimensions and values.
- Do not guess or estimate missing parameters.
- Represent unavailable information as `null`.
- Use consistent units.
- Generate a concise design description.
- Use the visual information to understand the layout and architectural context.

## 6.2 Structured Project Parameters

The extracted project information is stored as structured JSON.

The parameter structure includes:

```json
{
  "plot": {
    "length": null,
    "width": null
  },
  "area": null,
  "bedrooms": null,
  "toilets": null,
  "floors": null,
  "vastu_compliant": null,
  "parking": null
}
```

The exact values depend on the information available in the uploaded project files.

Unknown values are represented as `null` instead of being inferred.

## 6.3 Analysis Normalization

The Gemini response is normalized before persistence.

This stage ensures that the generated analysis follows the expected application data structure and that values are suitable for storage and search.

---

# 7. Embedding Generation and Vector Storage

## 7.1 BGE-M3

ArchiveIQ uses BGE-M3 to generate semantic embeddings.

Model:

```text
onnx-community/bge-m3-ONNX
```

Embedding dimensions:

```text
1024
```

The embedding model runs locally inside the TypeScript worker through Hugging Face Transformers.js.

A separate Python embedding service is not required for the main project-analysis pipeline.

## 7.2 Embedding Input

The embedding is generated from the normalized project analysis, including the relevant design description and project information.

The purpose is to represent the architectural project as a vector that can be compared with natural-language search queries.

## 7.3 Vector Storage

The generated embedding is stored in PostgreSQL using pgvector.

The project analysis and its embedding are associated with the corresponding project.

The intended relationship is one project to one project-analysis record.

The `project_data` table uses a unique project reference to prevent duplicate analysis records for the same project.

## 7.4 Similarity Search

Semantic retrieval uses vector similarity.

The query embedding is compared with stored project embeddings using cosine distance.

Vector similarity is used to rank semantically relevant projects, while structured filters determine which projects satisfy the user's explicit requirements.

---

# 8. Project Search Architecture

ArchiveIQ provides two search approaches:

1. Structured search.
2. Natural-language search.

Both approaches ultimately use the project metadata stored in PostgreSQL.

## 8.1 Structured Search

Users can specify requirements through available search filters.

Supported project parameters include:

- Plot length.
- Plot width.
- Built-up area / project area.
- Bedrooms.
- Toilets.
- Floors.
- Vastu compliance.
- Parking.

The supported comparison operators include:

| Operator | Meaning |
|---|---|
| `eq` | Equal to |
| `lt` | Less than |
| `lte` | Less than or equal to |
| `gt` | Greater than |
| `gte` | Greater than or equal to |
| `between` | Within a specified range |

The exact supported operators depend on the field and the search implementation.

Boolean fields such as Vastu compliance and parking support equality comparisons.

## 8.2 Natural-Language Search

Users can describe their requirements in natural language.

Example:

> Find a north-facing two-bedroom house with parking and a built-up area below 1000 sq ft.

The query parser interprets the user's request and identifies:

- Structured requirements.
- Numerical constraints.
- Boolean requirements.
- Semantic search intent.

It then prepares the structured filters and semantic query used by the search system.

## 8.3 Search Execution

The search implementation uses the PostgreSQL function:

```text
public.search_projects(...)
```

The function applies supported structured filters against project metadata.

When a semantic query embedding is supplied, vector similarity is used to rank eligible results.

### Search Flow

```mermaid
flowchart TD
    A[User Search Query] --> B{Search Type}

    B -->|Structured| C[Build Structured Filters]
    B -->|Natural Language| D[Query Parser]

    D --> E[Extract Structured Filters]
    D --> F[Prepare Semantic Query]

    E --> G[Search Function]
    F --> H[Generate Query Embedding]

    C --> G
    H --> G

    G --> I[Apply Metadata Constraints]
    I --> J[Calculate Semantic Similarity if Provided]
    J --> K[Rank and Return Results]
```

## 8.4 Search Accuracy

Structured constraints are applied before semantic ranking.

This is important because vector similarity alone cannot guarantee that a project satisfies exact architectural requirements.

For example, a user requesting exactly three bedrooms should not receive a four-bedroom project simply because its description is semantically similar.

The search implementation uses AND semantics for the supplied structured filters.

Unknown or `null` metadata values are not treated as satisfying numerical or boolean constraints.

Semantic similarity is used to rank projects that satisfy the structured requirements, not to override those requirements.

---

# 9. Design Generation Tool

The Design Generation Tool allows users to generate architectural floor plans from natural-language requirements.

It uses Google Gemini to generate structured layout data, Python to validate the generated geometry, and ezdxf to produce editable CAD drawings.

The service is implemented using Python and FastAPI and operates as a separate backend service within the ArchiveIQ architecture.

## 9.1 Design Generation Architecture

```mermaid
flowchart TD
    A[User Requirements] --> B[FastAPI Endpoint]
    B --> C[Requirement Processing]
    C --> D{Vastu Requested?}

    D -->|Yes| E[Load vastu.md]
    D -->|No| F[Build Generation Prompt]

    E --> F
    F --> G[Google Gemini]
    G --> H[Structured Floor Plan JSON]

    H --> I[Python Validation]

    I --> J{Valid Design?}

    J -->|No| K[Collect Validation Errors]
    K --> L[Build Correction Prompt]
    L --> G

    J -->|Yes| M[DXF Generation]
    M --> N[ezdxf]
    N --> O[Generated DXF File]
    O --> P[API Response]
```

## 9.2 API Endpoint

The design-generation service exposes:

```http
POST /api/design/generate
```

Example request:

```json
{
  "query": "Generate a two-floor house with three bedrooms, parking and Vastu compliance on a 30 by 40 feet plot."
}
```

The request contains natural-language design requirements.

The service interprets the requirements and prepares the prompt for Gemini.

## 9.3 Vastu Context

Vastu guidelines are maintained in a local reference file:

```text
vastu.md
```

The application checks whether the user explicitly requested Vastu compliance.

If Vastu is requested:

1. The application loads the contents of `vastu.md`.
2. The guidelines are included in the Gemini generation prompt.
3. Gemini uses the guidelines while generating the layout.

If Vastu is not requested, the Vastu reference content is not included in the prompt.

This keeps the generation process conditional rather than imposing Vastu constraints on every design.

### Vastu Guidelines

The reference file contains guidelines related to:

- Main entrance direction.
- Living room placement.
- Kitchen placement.
- Bedroom placement.
- Bathroom and toilet placement.
- Staircase placement.
- Pooja room placement.
- Parking placement.
- Natural light and ventilation.
- Open spaces and spatial planning.
- Multi-floor orientation consistency.

Vastu preferences are treated as design constraints, but valid geometry and functional layouts take priority when all preferences cannot be satisfied.

## 9.4 Structured Design Generation

Gemini generates structured JSON representing the proposed floor plan.

The generated data is validated against Pydantic models before further processing.

### Room

```python
class Room(BaseModel):
    name: str
    x: float
    y: float
    width: float
    length: float
```

### Opening

```python
class Opening(BaseModel):
    type: str
    wall: str
    position: float
    width: float
    room: str
    connects_to: str | None = None
```

### Floor

```python
class Floor(BaseModel):
    floor_number: int
    floor_name: str
    rooms: list[Room]
    openings: list[Opening] = []
```

### Design Specification

```python
class DesignSpecification(BaseModel):
    plot_width: float
    plot_length: float
    unit: str = "feet"
    floors: list[Floor]
```

The generated JSON contains the plot dimensions, floor information, room geometry and openings.

Coordinates and dimensions are used to construct the final CAD drawing.

## 9.5 Geometry Validation

The generated layout is validated using Python before DXF generation.

The validation process checks:

- Plot dimensions are positive.
- At least one floor exists.
- Floor numbers are unique and consecutive.
- Every floor contains rooms.
- Room dimensions are positive.
- Room coordinates are within the plot boundary.
- Rooms do not overlap on the same floor.
- Openings reference valid rooms.
- Opening types and wall references are valid.
- Opening positions and widths are valid.
- Multi-floor staircase geometry is consistent when applicable.

Different floors can reuse the same coordinates because they represent separate vertical levels.

The validation process prevents invalid geometry from being directly converted into the final drawing.

## 9.6 Feedback-Based Correction

If the generated layout fails validation, the application does not immediately return an invalid DXF.

Instead:

1. The validation process identifies the errors.
2. The previous generated design is retained.
3. The validation errors are included in a correction prompt.
4. Gemini receives the previous design and the correction instructions.
5. Gemini generates a revised design.
6. Python validates the revised design again.

The process can be repeated for up to three generation attempts.

```mermaid
flowchart TD
    A[Gemini Generates Design] --> B[Validate Design]
    B --> C{Validation Passed?}

    C -->|Yes| D[Generate DXF]
    C -->|No| E[Collect Errors]

    E --> F{Attempts Remaining?}
    F -->|Yes| G[Send Design + Errors to Gemini]
    G --> A

    F -->|No| H[Return Generation Failure]
```

This approach uses deterministic Python validation to provide feedback to the generative model.

It reduces the likelihood of returning geometrically invalid layouts, although it does not guarantee that every generated design is architecturally correct.

## 9.7 DXF Generation

After successful validation, the structured design data is passed to ezdxf.

The DXF generator converts the floor-plan geometry into CAD entities.

The generated drawing can contain:

- Room boundaries.
- Walls.
- Doors and openings.
- Windows.
- Room labels.
- Dimensions and annotations.
- Floor-plan elements.

The resulting DXF file can be opened and edited using compatible CAD software.

The DXF generation process uses the validated coordinates and dimensions rather than relying on the visual appearance of the Gemini response.

## 9.8 Design Generation Output

The service returns the generated DXF drawing through the API response.

The output is intended to be an editable architectural drawing rather than just an image of a floor plan.

---

# 10. Database Architecture

ArchiveIQ uses Supabase PostgreSQL as its primary database.

The database stores user information, project records, extracted project analysis and vector embeddings.

## 10.1 Main Tables

### Users

Stores application user information and role assignments.

Conceptual structure:

| Column | Purpose |
|---|---|
| `id` | References the Supabase Auth user |
| `name` | User's name |
| `username` | Username |
| `email` | Email address |
| `role` | `admin` or `architect` |
| `created_at` | Account creation timestamp |

Supabase Auth manages authentication credentials.

The application user table stores additional profile and role information.

### Projects

Stores architectural project information.

| Column | Purpose |
|---|---|
| `id` | Project identifier |
| `name` | Project name |
| `description` | Project description |
| `storage_path` | Project file storage location |
| `processing_status` | Processing state |
| `created_at` | Project creation timestamp |

The processing status represents the state of project analysis.

Typical states include:

- `pending`
- `processing`
- `completed`
- `failed`

### Project Data

Stores the structured AI-generated analysis and semantic embedding.

| Column | Purpose |
|---|---|
| `id` | Analysis record identifier |
| `project_id` | Associated project |
| `parameters` | Structured project parameters in JSONB |
| `design_description` | Extracted design description |
| `embedding` | BGE-M3 vector embedding |

The `project_id` is intended to be unique so that a project has one consolidated analysis record.

### Conceptual Entity Relationship

```mermaid
erDiagram
    AUTH_USERS ||--|| USERS : profile
    USERS ||--o{ PROJECTS : manages
    PROJECTS ||--|| PROJECT_DATA : analyzed_as

    AUTH_USERS {
        uuid id PK
    }

    USERS {
        uuid id PK
        string name
        string username
        string email
        string role
        timestamp created_at
    }

    PROJECTS {
        uuid id PK
        string name
        string description
        string storage_path
        string processing_status
        timestamp created_at
    }

    PROJECT_DATA {
        uuid id PK
        uuid project_id FK
        jsonb parameters
        text design_description
        vector embedding
    }
```

The exact foreign-key relationships and ownership constraints should be kept consistent with the deployed Supabase schema.

## 10.2 PostgreSQL Extensions

The database uses:

- `vector` for vector data and similarity search.
- `pgmq` for background job processing.

The vector extension must be enabled before creating vector columns and indexes.

## 10.3 Vector Index

The project embedding is stored as a 1024-dimensional vector.

An HNSW index can be used to improve approximate nearest-neighbour search performance with cosine distance.

The index configuration must match the deployed database schema.

## 10.4 Search Function

The database exposes:

```text
public.search_projects(...)
```

This function handles supported structured filters and optional vector-based ranking.

It is responsible for applying the metadata constraints before returning relevant projects.

---

# 11. Storage Architecture

Supabase Storage is used for the original uploaded architectural files.

The primary bucket is:

```text
archiveiq-projects
```

The bucket is private.

Access to project files is controlled through authentication and storage policies.

The background worker accesses the files using server-side credentials.

Original files are retained so that authorized users can download them and projects can be reprocessed when required.

Extracted intermediate data is used to construct the consolidated Gemini input.

---

# 12. Security and Access Control

ArchiveIQ uses Supabase Auth and PostgreSQL Row Level Security to control access.

### Authentication

- Supabase Auth manages user authentication.
- The application retrieves the authenticated user's profile and role.
- Role-based checks protect Admin and Architect routes.

### Authorization

- Administrators have access to administrative project and user management functionality.
- Architects access the architect-facing project discovery and design functionality.
- Project access and file downloads must be checked against the relevant authorization rules.

### Service Credentials

The Supabase secret key, PostgreSQL connection string and Gemini API key are used only in server-side processes.

They must never be exposed to browser-side code.

### Storage Security

The project storage bucket is private.

Storage access policies must prevent unauthorized access to uploaded architectural files.

---

# 13. Environment Configuration

## 13.1 Main Application

The main application uses `.env.local`.

```env
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=

# PostgreSQL
DATABASE_URL=

# Gemini
GEMINI_API_KEY=

# Application URL
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Client-side Supabase publishable key |
| `SUPABASE_SECRET_KEY` | Server-side administrative access |
| `DATABASE_URL` | PostgreSQL connection string |
| `GEMINI_API_KEY` | Gemini API authentication |
| `NEXT_PUBLIC_SITE_URL` | Application base URL |

## 13.2 Design Generation Service

The Python service uses its own `.env` file.

```env
GEMINI_API_KEY=
```

The service requires the Gemini API key to communicate with the model.

Environment variables for the design service should remain separate from the main application's browser-exposed configuration.

---

# 14. Application Execution

## 14.1 Main Application

Install dependencies:

```bash
npm install
```

Start the Next.js development server:

```bash
npm run dev
```

Application URL:

```text
http://localhost:3000
```

## 14.2 Background Worker

Run the project-processing worker:

```bash
npx tsx workers/process-project.ts
```

Inspect the queue:

```bash
npx tsx workers/read-queue.ts
```

The processor currently handles one available queue job per execution.

## 14.3 Design Generation Service

Create and activate the Python virtual environment:

```bash
python3 -m venv venv
source venv/bin/activate
```

Install dependencies:

```bash
pip install fastapi uvicorn google-genai ezdxf python-dotenv pydantic
```

Start the service:

```bash
uvicorn main:app --reload
```

API documentation:

```text
http://127.0.0.1:8000/docs
```

Generation endpoint:

```text
POST /api/design/generate
```

---

# 15. AI Workflow Orchestration

ArchiveIQ uses custom application-level orchestration to coordinate its AI workflows.

It does not currently depend on LangChain, LangGraph or CrewAI.

## 15.1 Project Analysis Orchestration

The TypeScript worker coordinates:

1. Queue message retrieval.
2. Project file downloads.
3. File-format identification.
4. Format-specific extraction.
5. Consolidated analysis input construction.
6. One Gemini analysis call per project.
7. Analysis normalization and validation.
8. BGE-M3 embedding generation.
9. Database persistence.
10. Processing status updates.

The project analysis workflow uses one consolidated Gemini call for all files belonging to a project.

Embedding generation is a separate operation and does not represent another project-analysis call.

## 15.2 Design Generation Orchestration

The Python service coordinates:

1. Natural-language requirement processing.
2. Conditional Vastu context loading.
3. Gemini structured design generation.
4. Pydantic data validation.
5. Geometric validation.
6. Feedback generation when validation fails.
7. Corrective Gemini generation attempts.
8. DXF generation after successful validation.
9. API response delivery.

The design-generation workflow can make multiple Gemini calls when generated layouts fail validation and need correction.

## 15.3 Orchestration Approach

Both workflows use custom orchestration implemented in application code.

The orchestration logic controls the order of operations, manages intermediate data, handles validation, and determines when the workflow can proceed to the next stage.

The workflows are not multi-agent systems. They coordinate application services and AI model calls through deterministic application logic.

---

# 16. Current System Limitations

## Main Application

- DWG, FBX and DGN processing are not implemented.
- OCR is not currently part of the PDF extraction pipeline.
- The background worker processes one queued job per execution.
- Analysis quality depends on the information available in uploaded files and their visual representations.
- Search accuracy depends on the quality of extracted metadata and the availability of relevant project data.

## Design Generation

- Generated designs depend on Gemini's ability to follow the supplied architectural constraints.
- Geometric validation does not guarantee complete architectural correctness.
- Validation does not replace professional architectural review.
- Building regulations, structural safety, construction feasibility and local code compliance require separate verification.
- Vastu compliance is based on the supplied guidelines and should not be treated as certified compliance.
- The design-generation service operates separately from the Next.js application and requires its own runtime and configuration.

---

# 17. Future Architectural Improvements

Potential areas for further development include:

- Continuous background-worker execution and scalable job processing.
- Improved worker concurrency and retry handling.
- Expanded CAD and 3D file-format support.
- More advanced project metadata extraction.
- Improved semantic and structured search evaluation.
- Enhanced geometric validation for room adjacency, circulation and opening connectivity.
- More detailed CAD output, including wall thicknesses, door swings, windows, dimensions and annotations.
- Improved multi-floor coordination and staircase alignment.
- Design reference retrieval using existing ArchiveIQ projects.
- Integration of the design-generation service into a unified application workflow.
- Additional architectural and building-code validation.

These improvements should be distinguished from currently implemented functionality when documenting system behavior.

---

## 18. Summary

ArchiveIQ combines architectural project analysis, project discovery and AI-powered design generation in one platform.

The main application uses Next.js and Supabase to manage users, projects and architectural files.

The TypeScript worker processes uploaded project files, consolidates their extracted information, uses Gemini for structured analysis, generates BGE-M3 embeddings and persists the results for search.

The project discovery system combines structured metadata filtering with semantic vector similarity.

The Design Generation Tool uses a separate Python/FastAPI service to interpret architectural requirements, generate structured floor-plan data using Gemini, validate geometry through Python, and produce editable DXF drawings using ezdxf.

Together, these components provide an AI-assisted workflow for managing existing architectural projects, discovering relevant designs and generating new floor plans.

**ArchiveIQ — Intelligent architectural project analysis, discovery and design generation.**