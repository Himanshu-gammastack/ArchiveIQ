# ArchiveIQ — Research, Approaches, Accuracy & Cost Analysis

## 1. Overview

During the development of ArchiveIQ, two approaches were researched for processing architectural project files and making them searchable.

1. **Direct Multimodal Embedding**
2. **Hybrid Processing: LLM-based extraction + structured database + semantic embeddings**

The first approach was simpler and offered direct image-to-file search, but had limitations with CAD and 3D files and lower natural-language search accuracy.

The second approach provided better control over architectural data, supported structured filtering, and achieved higher search accuracy. It was therefore selected for the final implementation.

---

## 2. Approach 1 — Direct Multimodal Embedding

### How it works

In this approach, files are sent directly to a multimodal embedding model.

The model converts the uploaded files into vector representations, which are stored in a vector database.

At search time:

1. The user's query is sent to the same multimodal embedding model.
2. The query is converted into a vector.
3. The query vector is compared against vectors stored in the vector database.
4. The most similar files are returned.

### Processing flow

**File ingestion**

`Original files → Multimodal embedding model → Vectors → Vector database`

**Search**

`User query → Multimodal embedding model → Query vector → Vector similarity search → Results`

### Advantages

- Simple architecture with fewer processing steps.
- Files can be embedded directly without first extracting and normalising their contents.
- Supports image-to-file search, allowing users to search for files using image-based queries.

### Limitations

- Does not support 3D models in the researched implementation.
- Does not support CAD files in the researched implementation.
- Vector similarity is not reliable enough for precise numerical and structured architectural conditions.

### Models researched

| Model | Supported input | Cost |
|---|---|---|
| Gemini Embedding 2 | Text and images | Text: $0.20 / 1M tokens; image: $0.45 / 1M tokens |
| BRepCLIP | Text, images and CAD files | Open source |
| ULIP-2 | Text, images and 3D models | Open source |

### Accuracy

| Evaluation | Accuracy |
|---|---:|
| Natural-language search using Gemini Embedding 2 | **50%** |

This result demonstrated that direct multimodal embedding was not sufficiently accurate for the architectural search requirements tested.

---

## 3. Approach 2 — Hybrid Processing

### How it works

Instead of embedding the original files directly, this approach first extracts useful information from them.

The extracted text, metadata and visual representations are sent to a Large Language Model (LLM). The LLM analyses the information and produces structured JSON data.

The structured information is then embedded and stored in a vector database in the initial version of this approach.

### Processing flow

`Original files → Text/metadata extraction + image representation → LLM → Structured JSON → Embedding model → Vector database`

### Search flow

`User query → Embedding model → Query vector → Vector similarity search → Results`

### Models researched for file processing

| Model | Input cost / 1M tokens | Output cost / 1M tokens |
|---|---:|---:|
| Gemini 3.1 Flash-Lite | $0.25 | $1.50 |
| Gemini 3.8 Flash | $0.75 | $3.75 |
| Gemini 3.5 Flash-Lite | $0.30 | $2.50 |
| GPT 6 Luna | $0.10 | $0.50 |
| Claude Haiku | $0.10 | $0.50 |

*These are the prices recorded during the research. The exact model/provider identifiers and applicable pricing tier should be verified before using the figures for production cost estimates.*

### File-to-structured-data accuracy

| Model | Accuracy |
|---|---:|
| Gemini 3.1 Flash-Lite | 85% |
| Gemini 3.8 Flash | **90.8%** |

### Natural-language search accuracy

| Model | Accuracy |
|---|---:|
| Gemini 3.1 Flash-Lite | 65% |
| Gemini 3.8 Flash | **70%** |

### Limitation discovered

Although the LLM generated structured data with good accuracy, embedding all the extracted information into vectors introduced another problem.

Vector embeddings are designed to represent semantic similarity. They are not reliable replacements for exact numerical comparisons.

For example, a query such as:

- Find a house with exactly 2 bedrooms.
- Find a house with a built-up area below 1,000 sq. ft.
- Find a house with at least 4 toilets.

requires precise comparisons. A vector similarity search can return semantically related projects without satisfying every numerical condition.

This was the main reason for refining the hybrid approach.

---

## 4. Final Architecture — Structured Data + Semantic Search

### Why the architecture was changed

The research showed that numerical and categorical architectural parameters should not be compared using vector similarity alone.

Instead, the LLM should generate two separate outputs:

1. **Structured data:** Architectural parameters such as bedrooms, toilets, floors, plot dimensions, built-up area, parking and Vastu compliance.
2. **Design description:** A natural-language description of the project's architectural style, appearance and design characteristics.

These two outputs serve different search purposes and should be stored separately.

### File processing

`Original files → Text/metadata extraction + image representation → Gemini → Structured parameters + design description`

The outputs are stored as follows:

| Output | Storage | Purpose |
|---|---|---|
| Structured parameters | Normal PostgreSQL columns / JSON data | Exact filters and numerical comparisons |
| Design description | Vector embedding in PostgreSQL with pgvector | Semantic and design-based search |

The design description is embedded using **BAAI/bge-m3**.

### Final search architecture

When a user enters a natural-language query, it is first sent to an LLM for query structuring.

The LLM separates the query into:

- Structured parameters and conditions.
- Semantic query, if one exists.

The structured parameters are searched in PostgreSQL using exact filters and comparisons.

If a semantic query exists, it is converted into a vector using BAAI/bge-m3 and searched against the stored design-description embeddings.

The results from these search paths are combined to produce the final results.

### Search flow

`Natural-language query → Gemini query structuring`

Then:

**Structured search**

`Extracted parameters → PostgreSQL filters → Matching projects`

**Semantic search**

`Semantic query → BAAI/bge-m3 → Query vector → pgvector similarity search`

Finally:

`Combine applicable results → Return matching projects`

### Example

User query:

"Find a luxury house with 2 bedrooms and a built-up area below 1,000 sq. ft."

The query is separated into:

**Structured conditions**
- Bedrooms = 2
- Built-up area < 1,000 sq. ft.

**Semantic query**
- Luxury house

PostgreSQL handles the exact bedroom and built-up-area conditions. The semantic query is embedded and compared against the design-description vectors.

This allows ArchiveIQ to search for both exact architectural requirements and subjective design characteristics.

### Advantages of the final architecture

- Numerical conditions are evaluated using database comparisons instead of vector similarity.
- Supports exact structured filtering.
- Supports natural-language search.
- Supports semantic searches for concepts such as luxury, modern, minimalistic and contemporary design.
- Structured filters can be exposed directly in the UI for faster and more controlled searches.
- Semantic search and structured search can work together.
- The design-description embedding avoids using vector similarity as the sole mechanism for matching every project parameter.

---

## 5. Final Accuracy Results

The final architecture was evaluated using structured data generated by Gemini 3.8 Flash and query structuring using Gemini 3.1 Flash-Lite.

| Component | Model | Reported accuracy |
|---|---|---:|
| Project file analysis and structured-data generation | Gemini 3.8 Flash | 90.8% |
| Query structuring during search | Gemini 3.1 Flash-Lite | — |
| Final search over the generated structured data | Combined final search approach | **89%** |

The **89% search accuracy** is the final reported result and is the most relevant accuracy figure for the final software approach.

The earlier 50%, 65% and 70% results belong to the earlier search approaches and should not be confused with the final architecture's reported result.

*The 89% figure represents the tested evaluation setup, not a guarantee of accuracy for every possible query or dataset.*

---

## 6. Final Model Selection

### File processing

The primary model and fallback order selected for file processing:

1. `gemini-3.8-flash`
2. `gemini-3.5-flash-lite`
3. `gemini-3.6-flash`

### Search query processing

The primary model and fallback order selected for search query processing:

1. `gemini-3.1-flash-lite`
2. `gemini-3.5-flash-lite`
3. `gemini-3.6-flash`

### Embedding model

**BAAI/bge-m3**

The model is used for embedding design descriptions and semantic search queries.

### Why fallback models were added

During testing, Gemini models sometimes returned a 503 response:

`This model is currently experiencing high demand`

To improve availability and avoid processing failures caused by temporary model unavailability, fallback models were added.

If the primary model is unavailable, the system can attempt the next model in the configured order.

---

## 7. Final Technology Decisions

| Component | Selected approach / model |
|---|---|
| File understanding | Gemini-based multimodal LLM analysis |
| Structured-data generation | Gemini 3.8 Flash, with fallbacks |
| Search query structuring | Gemini 3.1 Flash-Lite, with fallbacks |
| Embedding model | BAAI/bge-m3 |
| Structured storage | PostgreSQL |
| Vector storage and similarity search | PostgreSQL + pgvector |
| Search strategy | Structured filtering + semantic vector search |

---

## 8. Conclusion

The research began with direct multimodal embeddings because they offer a simple way to represent and search files. However, their limitations with CAD and 3D files, along with the measured natural-language search accuracy, made them insufficient for ArchiveIQ's requirements.

The first hybrid approach improved file understanding by extracting information and using an LLM to generate structured data. However, embedding all that information still produced inaccurate numerical comparisons.

The final architecture addresses this by separating structured architectural parameters from semantic design descriptions.

- PostgreSQL handles exact numerical and categorical conditions.
- BAAI/bge-m3 handles semantic design similarity.
- Gemini converts natural-language queries into structured conditions and semantic search terms.

This combination provides both precise filtering and flexible natural-language search, achieving a reported **89% search accuracy** in the final evaluation setup.

It is therefore the selected architecture for ArchiveIQ.