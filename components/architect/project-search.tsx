
"use client";

import { useState } from "react";
import Link from "next/link";
import { Search, Loader2, FolderOpen } from "lucide-react";

interface SearchResult {
  project_id: string;
  project_name: string;
  project_description: string | null;
  parameters: {
    plot?: {
      length: number | null;
      width: number | null;
    };
    area: number | null;
    bedrooms: number | null;
    toilets: number | null;
    floors: number | null;
    vastu_compliant: boolean | null;
    parking: boolean | null;
  };
  design_description: string;
  similarity: number | null;
}

interface SearchResponse {
  query: string;
  parsed_query: {
    filters: Array<{
      field: string;
      operator: string;
      value: number | boolean;
      value_to?: number;
    }>;
    semantic_query: string;
  };
  count: number;
  results: SearchResult[];
}

export default function ProjectSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [parsedQuery, setParsedQuery] =
    useState<SearchResponse["parsed_query"] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!query.trim()) return;

    setLoading(true);
    setError("");
    setResults([]);
    setParsedQuery(null);

    try {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: query.trim(),
          limit: 20,
          offset: 0,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Search failed.");
      }

      setResults(data.results || []);
      setParsedQuery(data.parsed_query);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="mt-10">
      <div>
        <h3 className="text-xl font-semibold">Find Projects</h3>
        <p className="mt-1 text-sm text-(--muted-text)">
          Describe the architectural project you're looking for.
        </p>
      </div>

      <form onSubmit={handleSearch} className="mt-5">
        <div className="flex flex-col gap-3 rounded-xl border border-(--border) bg-(--surface) p-3 sm:flex-row">
          <div className="flex flex-1 items-center gap-3 px-2">
            <Search className="h-5 w-5 shrink-0 text-(--muted-text)" />

            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="e.g. Find a 3 bedroom house with modern minimal design..."
              className="w-full bg-transparent py-2 text-sm text-(--app-text) outline-none placeholder:text-(--muted-text)"
            />
          </div>

          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="flex items-center justify-center gap-2 rounded-lg bg-red-600 px-6 py-3 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Searching...
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                Search
              </>
            )}
          </button>
        </div>
      </form>

      {error && (
        <div className="mt-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-400">
          {error}
        </div>
      )}

      {parsedQuery && (
        <div className="mt-6 rounded-xl border border-(--border) bg-(--surface) p-4">
          <p className="text-sm font-medium">Search interpretation</p>

          {parsedQuery.filters.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {parsedQuery.filters.map((filter, index) => (
                <span
                  key={`${filter.field}-${index}`}
                  className="rounded-full bg-(--surface-secondary) px-3 py-1 text-xs text-(--app-text)"
                >
                  {filter.field} {filter.operator} {filter.value}
                  {filter.value_to !== undefined && ` – ${filter.value_to}`}
                </span>
              ))}
            </div>
          )}

          {parsedQuery.semantic_query && (
            <p className="mt-3 text-sm text-(--muted-text)">
              Design search: {parsedQuery.semantic_query}
            </p>
          )}
        </div>
      )}

      {parsedQuery && (
        <div className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <h4 className="text-lg font-semibold">Search Results</h4>
            <span className="text-sm text-(--muted-text)">
              {results.length} projects found
            </span>
          </div>

          {results.length === 0 ? (
            <div className="rounded-xl border border-dashed border-(--border) bg-(--surface) px-6 py-12 text-center">
              <FolderOpen className="mx-auto h-8 w-8 text-(--muted-text)" />
              <p className="mt-3 font-medium">No matching projects</p>
              <p className="mt-1 text-sm text-(--muted-text)">
                Try changing your search criteria.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {results.map((project) => (
                <Link
                  href={`/architect/projects/${project.project_id}`}
                  key={project.project_id}
                  className="rounded-xl border border-(--border) bg-(--surface) p-5 transition hover:border-red-500/50 hover:bg-(--surface-secondary)"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h5 className="font-semibold">{project.project_name}</h5>

                    {project.similarity !== null && (
                      <span className="shrink-0 rounded-full bg-green-500/10 px-2 py-1 text-xs text-green-500">
                        {(project.similarity * 100).toFixed(1)}% match
                      </span>
                    )}
                  </div>

                  <p className="mt-2 line-clamp-2 text-sm text-(--muted-text)">
                    {project.project_description || "No project description"}
                  </p>

                  <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                    <Parameter label="Bedrooms" value={project.parameters?.bedrooms} />
                    <Parameter label="Toilets" value={project.parameters?.toilets} />
                    <Parameter label="Floors" value={project.parameters?.floors} />
                    <Parameter
                      label="Area"
                      value={
                        project.parameters?.area !== null &&
                        project.parameters?.area !== undefined
                          ? `${project.parameters.area} sq ft`
                          : null
                      }
                    />
                  </div>

                  <p className="mt-4 text-xs font-medium text-red-500">
                    View project →
                  </p>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Parameter({
  label,
  value,
}: {
  label: string;
  value: string | number | null | undefined;
}) {
  return (
    <div>
      <p className="text-xs text-(--muted-text)">{label}</p>
      <p className="mt-1 font-medium">{value ?? "Not specified"}</p>
    </div>
  );
}
