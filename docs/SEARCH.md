# ArchiveIQ — Project Search Pipeline

## 1. Overview

ArchiveIQ provides two ways to discover architectural projects:

1. Structured search using explicit project requirements and filters.
2. Natural-language search using a description of the desired project.

The search system combines structured project metadata with semantic vector similarity.

The goal is to retrieve projects that satisfy the user's requirements while also considering the meaning and design context of the query.

## 2. Search Architecture

```mermaid
flowchart TD
    U[Architect] --> UI[Project Search UI]
    UI --> API[Search API]

    API --> MODE{Search Mode}

    MODE -->|Structured| FILTERS[Structured Filters]
    MODE -->|Natural Language| PARSER[Gemini Query Parser]

    PARSER --> PARSED[Filters + Semantic Query]

    FILTERS --> SEARCH[Search Processing]
    PARSED --> SEARCH

    SEARCH --> EMBED[Generate Query Embedding]
    SEARCH --> SQL[search_projects PostgreSQL Function]
    EMBED --> SQL

    SQL --> META[Metadata Filtering]
    SQL --> VECTOR[Vector Similarity]

    META --> RESULTS[Ranked Project Results]
    VECTOR --> RESULTS

    RESULTS --> API
    API --> UI
```

## 3. Search Implementation

Important application files:

```text
app/
└── api/
    └── search/
        └── route.ts

components/
└── architect/
    └── project-search.tsx

lib/
└── search/
    └── query-parser.ts

workers/
└── lib/
    └── embedding.ts
```

The search API coordinates the query parser, embedding generation, and PostgreSQL search function.

The architect search interface provides structured-filter and natural-language search modes.

Structured filters are the default search experience.

## 4. Search Modes

### 4.1 Structured Search

Structured search allows users to specify explicit project requirements.

Example:

```text
Bedrooms: 2
Toilets: 2
Floors: 1
Vastu compliant: Yes
```

The application sends the selected filters to the search API.

The search API passes the structured criteria to the PostgreSQL search function.

This mode is useful when users already know the project characteristics they want.

Advantages:

- Explicit requirements.
- Predictable filtering.
- No natural-language interpretation required.
- Suitable for numeric comparisons.
- Lower processing overhead than natural-language parsing.

### 4.2 Natural-Language Search

Natural-language search allows architects to describe a project in ordinary language.

Example:

```text
Find a north-facing two-bedroom house with parking
and a built-up area below 1000 square feet.
```

The query parser interprets the request and separates it into:

1. Structured metadata filters.
2. A semantic query describing the remaining design intent.

The output is used by the search API to execute the database search.

## 5. Natural-Language Query Parsing

Implementation:

```text
lib/search/query-parser.ts
```

The query parser uses Google Gemini to convert a natural-language request into a structured representation.

The configured low-cost parser model in the current implementation is:

```text
gemini-3.1-flash-lite
```

The parser should identify explicit requirements without inventing additional constraints.

For example:

Input:

```text
Find a two-bedroom house with built-up area below 1000 sq ft.
```

Conceptual parsed representation:

```json
{
  "filters": {
    "bedrooms": {
      "operator": "eq",
      "value": 2
    },
    "built_up_area": {
      "operator": "lt",
      "value": 1000
    }
  },
  "semantic_query": "two-bedroom house"
}
```

This example illustrates the intended representation. The exact property names and JSON structure must match the current parser schema.

### 5.1 Structured Filters

Explicit numeric or categorical requirements should be represented as filters.

Examples:

| User requirement | Filter interpretation |
|---|---|
| Exactly 2 bedrooms | `eq 2` |
| Below 1000 sq ft | `lt 1000` |
| At least 3 toilets | `gte 3` |
| More than 2 floors | `gt 2` |
| Between 1000 and 1500 sq ft | `between 1000 and 1500` |
| Vastu compliant | Boolean requirement |

### 5.2 Semantic Query

The semantic query represents the meaning of the user's request that should be matched through project descriptions.

Examples:

- Modern minimalist house.
- Open-plan living space.
- Contemporary tropical architecture.
- Spacious family home.
- Traditional Indian architectural style.

The parser should not replace explicit numerical requirements with semantic similarity.

For example, if a user requests exactly two bedrooms, a project with three bedrooms should not become acceptable merely because its design description is semantically similar.

### 5.3 Query Parsing Principles

The parser should follow these rules:

- Extract only requirements supported by the user's query.
- Preserve explicit numerical values.
- Preserve comparison operators.
- Do not convert a strict requirement into a loose preference.
- Do not create filters from assumptions.
- Keep semantic intent separate from structured constraints.
- Do not silently discard unsupported or ambiguous requirements.

If a requirement cannot be represented by the available filter schema, it should not be falsely represented as a supported filter.

## 6. Supported Filter Operations

The search implementation supports the following comparison operations where applicable:

| Operator | Meaning | Example |
|---|---|---|
| `eq` | Equal to | Bedrooms = 2 |
| `lt` | Less than | Area < 1000 |
| `lte` | Less than or equal to | Area <= 1000 |
| `gt` | Greater than | Area > 1000 |
| `gte` | Greater than or equal to | Area >= 1000 |
| `between` | Within a range | Area between 1000 and 1500 |

The exact accepted field names and value types are defined by the query parser and database function.

### 6.1 Filter Categories

The current project search implementation includes filters for characteristics such as:

- Bedrooms.
- Toilets.
- Floors.
- Built-up area.
- Plot length.
- Plot width.
- Vastu compliance.
- Parking.

The exact JSON paths used for these properties must match the stored `parameters` structure.

## 7. Search Database Function

The application uses the PostgreSQL function:

```text
public.search_projects(...)
```

The function receives:

- Structured filter criteria in JSONB.
- A query embedding.
- Pagination-related integer arguments.

The function performs the database-side filtering and semantic similarity operations.

The application invokes the function through the Supabase database interface.

### 7.1 Metadata Filtering

Structured requirements are evaluated against the extracted project parameters.

For example:

```text
bedrooms = 2
built-up area < 1000
toilets >= 2
```

When multiple mandatory filters are supplied, they are combined as requirements that must all be satisfied.

A project that fails a mandatory filter should not be returned as a valid match simply because it has a high semantic similarity score.

### 7.2 Vector Similarity

Semantic search uses the BGE-M3 embedding generated from the project's design description.

The query is converted into an embedding in the same vector space.

The database compares the query embedding against stored project embeddings using cosine distance.

The pgvector cosine-distance operator is:

```sql
<=>
```

Cosine similarity can be represented as:

```sql
1 - (embedding <=> query_embedding)
```

Higher similarity indicates a closer semantic match.

The vector extension is installed in the `extensions` schema in the current database configuration, so schema-qualified operator usage may be required:

```sql
embedding OPERATOR(extensions.<=>) query_embedding
```

Use the exact operator qualification from the deployed SQL function.

Reference: [Supabase Vector Columns](https://supabase.com/docs/guides/ai/vector-columns).

### 7.3 Combined Search

The search system combines:

- Metadata constraints.
- Semantic similarity.

Conceptually:

```text
Search Results =
    Projects satisfying mandatory metadata filters
    +
    Semantic ranking of eligible projects
```

Metadata filtering determines which projects are eligible.

Vector similarity helps order eligible projects according to their relevance to the semantic query.

Semantic similarity should not override mandatory filter conditions.

## 8. Search Result Structure

The current search results include fields such as:

| Field | Purpose |
|---|---|
| `project_id` | Project identifier |
| `project_name` | Project name |
| `project_description` | Project description |
| `parameters` | Extracted structured project data |
| `design_description` | AI-generated design description |
| `similarity` | Semantic similarity value |

The API returns search results to the architect interface for display.

The exact response shape should be kept aligned with the current search API implementation.

## 9. Handling No-Match Queries

A critical search requirement is to distinguish between:

- A valid matching project.
- A semantically similar but structurally invalid project.
- A query for which no project satisfies the requested conditions.

For example:

```text
Find a house with exactly 2 bedrooms
and built-up area below 1000 sq ft.
```

If no project satisfies both conditions, the correct result is no matching project.

The system must not return a project with three bedrooms or an area above the limit as a valid result merely because its vector similarity is high.

### 9.1 Mandatory Conditions

All explicit mandatory constraints must be checked.

Examples:

- Exactly two bedrooms means two, not one or three.
- Below 1000 means strictly less than 1000.
- At least three toilets means three or more.
- Between two values means within the specified range according to the defined operator semantics.

### 9.2 Semantic Relevance Is Not Filter Satisfaction

Semantic similarity and filter satisfaction measure different things.

| Measurement | What it answers |
|---|---|
| Metadata filtering | Does this project satisfy the requested conditions? |
| Vector similarity | How semantically related is this project to the query? |

A high similarity score does not prove that a project satisfies its metadata requirements.

### 9.3 Missing Metadata

Missing or unknown metadata should not automatically be interpreted as satisfying a mandatory condition.

For example, if a project's bedroom count is missing, the search system should not assume it has exactly two bedrooms.

The exact handling of null values must be enforced consistently in the SQL function.

## 10. Example Search Scenarios

### Example 1 — Exact Match

Query:

```text
Find a house with exactly 2 bedrooms and 2 toilets.
```

Expected conditions:

```text
bedrooms = 2
toilets = 2
```

Only projects satisfying both conditions should be eligible.

### Example 2 — Numeric Range

Query:

```text
Find houses with built-up area between 1000 and 1500 sq ft.
```

Expected condition:

```text
built-up area between 1000 and 1500
```

The exact inclusion of boundary values depends on the operator definition used by the query parser and SQL function.

### Example 3 — Strict Upper Limit

Query:

```text
Find a two-bedroom house below 1000 sq ft.
```

Expected conditions:

```text
bedrooms = 2
built-up area < 1000
```

A project with a built-up area of exactly 1000 sq ft does not satisfy a strict less-than condition.

### Example 4 — Semantic Search

Query:

```text
Find a modern tropical house with open living spaces.
```

The query is primarily semantic.

The embedding should represent the architectural intent, and projects should be ranked according to their design descriptions.

### Example 5 — No Valid Match

Query:

```text
Find a house with exactly 5 bedrooms
and exactly 6 toilets.
```

If no project satisfies both conditions, the system should return no matching projects.

It should not relax the requirements without an explicit user action.

## 11. Performance Considerations

Search performance depends on:

- Number of projects.
- Metadata filtering selectivity.
- Vector index configuration.
- Embedding generation latency.
- Query parser latency.
- Database execution plan.
- Result pagination.

Potential optimizations:

- Keep structured search independent of Gemini query parsing.
- Generate query embeddings only when semantic search is required.
- Reuse embeddings for repeated identical semantic queries where appropriate.
- Index frequently filtered metadata fields.
- Use appropriate pgvector indexes as the dataset grows.
- Avoid retrieving unnecessary project fields.
- Keep result limits and pagination controlled.

Any embedding cache must account for the embedding model and its version. Embeddings from different models or incompatible configurations must not be compared directly.

## 12. Testing and Evaluation

Search quality should be tested using representative architectural queries.

Tests should cover:

1. Exact numerical filters.
2. Strict less-than and greater-than conditions.
3. Inclusive and exclusive boundaries.
4. Multiple simultaneous conditions.
5. Missing metadata.
6. Semantic-only queries.
7. Mixed semantic and structured queries.
8. Queries with no valid matching projects.
9. Ambiguous requirements.
10. Incorrect or unsupported filter interpretation.

### 12.1 Evaluation Principles

A result should be evaluated against the actual query constraints, not only semantic similarity.

For a query requiring exactly two bedrooms and built-up area below 1000 sq ft:

- A two-bedroom project below 1000 sq ft satisfies the constraints.
- A three-bedroom project does not.
- A two-bedroom project with 1100 sq ft does not.
- A project with missing bedroom metadata cannot be assumed to satisfy the requirement.

If no project satisfies the query, the correct behavior is to report no valid match rather than assign partial correctness to an invalid result.

## 13. Important Implementation Decisions

- Structured search is the default mode.
- Natural-language search uses a Gemini query parser.
- The parser separates metadata filters from semantic intent.
- BGE-M3 generates project and query embeddings in the same vector space.
- PostgreSQL performs metadata filtering and vector similarity search.
- Mandatory structured conditions must not be overridden by semantic relevance.
- No-match results must remain no-match results.

## 14. External References

- [Supabase Vector Columns](https://supabase.com/docs/guides/ai/vector-columns)
- [pgvector](https://github.com/pgvector/pgvector)
- [Google Gemini API](https://ai.google.dev/gemini-api/docs)
- [Transformers.js](https://huggingface.co/docs/transformers.js)