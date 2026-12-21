"use client";

import { useState } from "react";
import Link from "next/link";
import DxfViewerModal from "./dxf-viewer-modal";
import {
  Search,
  Loader2,
  FolderOpen,
  SlidersHorizontal,
  MessageSquareText,
  Download,
} from "lucide-react";

type SearchMode = "filters" | "natural";

interface SearchFilter {
  field: string;
  operator: string;
  value: number | boolean;
  value_to?: number;
}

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
  matched_count?: number | null;
  total_filters?: number | null;
}

interface SearchResponse {
  mode: SearchMode;
  query: string | null;
  parsed_query: {
    filters: SearchFilter[];
    semantic_query: string;
  };
  count: number;
  results: SearchResult[];
}

interface FilterValues {
  areaMin: string;
  areaMax: string;
  plotLength: string;
  plotWidth: string;
  bedrooms: string;
  toilets: string;
  floors: string;
  vastu: string;
  parking: string;
}

const INITIAL_FILTERS: FilterValues = {
  areaMin: "",
  areaMax: "",
  plotLength: "",
  plotWidth: "",
  bedrooms: "",
  toilets: "",
  floors: "",
  vastu: "",
  parking: "",
};

export default function ProjectSearch() {
  const [mode, setMode] = useState<SearchMode>("filters");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<FilterValues>(INITIAL_FILTERS);

  const [results, setResults] = useState<SearchResult[]>([]);
  const [parsedQuery, setParsedQuery] = useState<
    SearchResponse["parsed_query"] | null
  >(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [generatingDesign, setGeneratingDesign] = useState(false);
  const [designError, setDesignError] = useState("");
  const [showDesignDetails, setShowDesignDetails] = useState(false);
  const [generatedDxf, setGeneratedDxf] = useState<{
    file: Blob;
    filename: string;
    design: object;
  } | null>(null);
  const [designParameters, setDesignParameters] = useState({
    length: "",
    width: "",
    rooms: "",
  });

  function updateFilter(field: keyof FilterValues, value: string) {
    setFilters((previous) => ({
      ...previous,
      [field]: value,
    }));
  }

  function clearSearchState() {
    setResults([]);
    setParsedQuery(null);
    setError("");
    setHasSearched(false);
  }

  function buildFilters(): SearchFilter[] {
    const searchFilters: SearchFilter[] = [];

    const areaMin = filters.areaMin.trim() ? Number(filters.areaMin) : null;

    const areaMax = filters.areaMax.trim() ? Number(filters.areaMax) : null;

    // Area can have a minimum, maximum, or both.
    if (areaMin !== null && areaMax !== null) {
      searchFilters.push({
        field: "area",
        operator: "between",
        value: areaMin,
        value_to: areaMax,
      });
    } else if (areaMin !== null) {
      searchFilters.push({
        field: "area",
        operator: "gte",
        value: areaMin,
      });
    } else if (areaMax !== null) {
      searchFilters.push({
        field: "area",
        operator: "lte",
        value: areaMax,
      });
    }

    // Exact numeric filters.
    const exactFields: Array<{
      input: keyof FilterValues;
      field: string;
    }> = [
      { input: "plotLength", field: "plot.length" },
      { input: "plotWidth", field: "plot.width" },
      { input: "bedrooms", field: "bedrooms" },
      { input: "toilets", field: "toilets" },
      { input: "floors", field: "floors" },
    ];

    for (const item of exactFields) {
      const rawValue = filters[item.input].trim();

      if (rawValue !== "") {
        searchFilters.push({
          field: item.field,
          operator: "eq",
          value: Number(rawValue),
        });
      }
    }

    // Boolean filters.
    if (filters.vastu !== "") {
      searchFilters.push({
        field: "vastu_compliant",
        operator: "eq",
        value: filters.vastu === "yes",
      });
    }

    if (filters.parking !== "") {
      searchFilters.push({
        field: "parking",
        operator: "eq",
        value: filters.parking === "yes",
      });
    }

    return searchFilters;
  }

  async function executeSearch(requestBody: Record<string, unknown>) {
    setLoading(true);
    setError("");
    setDesignError("");
    setResults([]);
    setParsedQuery(null);
    setHasSearched(false);

    try {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...requestBody,
          limit: 20,
          offset: 0,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Search failed.");
      }

      const searchData = data as SearchResponse;

      setResults(searchData.results || []);
      setParsedQuery(searchData.parsed_query);
      setHasSearched(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  async function handleFilterSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const searchFilters = buildFilters();

    if (searchFilters.length === 0) {
      setError("Please select at least one search filter.");
      return;
    }

    const invalidNumber = searchFilters.some(
      (filter) =>
        typeof filter.value === "number" &&
        (!Number.isFinite(filter.value) || filter.value < 0),
    );

    if (invalidNumber) {
      setError("Please enter valid non-negative numbers.");
      return;
    }

    if (
      filters.areaMin &&
      filters.areaMax &&
      Number(filters.areaMin) >= Number(filters.areaMax)
    ) {
      setError("Maximum area must be greater than minimum area.");
      return;
    }

    await executeSearch({
      mode: "filters",
      filters: searchFilters,
    });
  }

  async function handleNaturalSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!query.trim()) return;

    await executeSearch({
      mode: "natural",
      query: query.trim(),
    });
  }

  async function handleGenerateDesign() {
    if (!query.trim()) {
      setDesignError("Enter a natural language design request first.");
      return;
    }

    setDesignError("");
    const parsedValue = (field: string) => {
      const filter = parsedQuery?.filters.find(
        (item) => item.field === field && typeof item.value === "number",
      );
      return filter ? String(filter.value) : "";
    };
    const length = parsedValue("plot.length") || filters.plotLength;
    const width = parsedValue("plot.width") || filters.plotWidth;
    const rooms = parsedValue("bedrooms") || filters.bedrooms;
    const params = { length, width, rooms };
    setDesignParameters(params);

    if (!length || !width || !rooms) {
      setShowDesignDetails(true);
      return;
    }

    await requestDesign(params);
  }

  async function requestDesign(params: {
    length: string;
    width: string;
    rooms: string;
  }) {
    const length = Number(params.length);
    const width = Number(params.width);
    const rooms = Number(params.rooms);
    if (
      !Number.isFinite(length) || length <= 0 ||
      !Number.isFinite(width) || width <= 0 ||
      !Number.isInteger(rooms) || rooms <= 0
    ) {
      setDesignError("Enter positive plot dimensions and a whole number of rooms.");
      return;
    }

    setGeneratingDesign(true);
    setDesignError("");
    try {
      const response = await fetch("/api/design/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: `${query.trim()}\n\nUse a plot that is ${length} ft long and ${width} ft wide. Include ${rooms} bedrooms/rooms.`,
        }),
      });

      if (!response.ok) {
        let message = "Design generation failed.";
        try {
          const data = await response.json();
          if (typeof data.error === "string") message = data.error;
        } catch {
          const details = await response.text();
          if (details) message = details;
        }
        throw new Error(message);
      }

      const payload = (await response.json()) as {
        design?: unknown;
        file_base64?: unknown;
        filename?: unknown;
      };
      const design = payload.design;
      if (
        !design ||
        typeof design !== "object" ||
        Array.isArray(design) ||
        typeof payload.file_base64 !== "string" ||
        typeof payload.filename !== "string"
      ) {
        throw new Error("The design service returned an invalid response.");
      }

      const fileBytes = Uint8Array.from(
        atob(payload.file_base64),
        (character) => character.charCodeAt(0),
      );
      const blob = new Blob([fileBytes], { type: "application/dxf" });
      if (blob.size === 0)
        throw new Error("The design service returned an empty file.");

      setGeneratedDxf({ file: blob, filename: payload.filename, design });
      setShowDesignDetails(false);
    } catch (err) {
      if (err instanceof Error) {
        try {
          const parsedError = JSON.parse(err.message);
          setDesignError(parsedError.detail || err.message);
        } catch {
          setDesignError(err.message);
        }
      } else {
        setDesignError("Design generation failed.");
      }
    } finally {
      setGeneratingDesign(false);
    }
  }

  async function handleDesignDetailsSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    await requestDesign(designParameters);
  }

  function changeMode(nextMode: SearchMode) {
    setMode(nextMode);
    clearSearchState();
  }

  const isPerfectMatch = (project: SearchResult) =>
    typeof project.matched_count === "number" &&
    typeof project.total_filters === "number" &&
    project.total_filters > 0 &&
    project.matched_count === project.total_filters;
  const perfectMatches = results.filter(isPerfectMatch);
  const similarResults = results.filter((project) => !isPerfectMatch(project));

  function renderProjectCard(project: SearchResult) {
    return (
      <Link
        href={`/architect/projects/${project.project_id}`}
        key={project.project_id}
        className="rounded-xl border border-(--border) bg-(--surface) p-5 transition hover:border-red-500/50 hover:bg-(--surface-secondary)"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h5 className="font-semibold">{project.project_name}</h5>
            {typeof project.matched_count === "number" &&
              typeof project.total_filters === "number" &&
              project.total_filters > 0 && (
                <span
                  className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                    isPerfectMatch(project)
                      ? "bg-green-500/10 text-green-500"
                      : "bg-yellow-500/10 text-yellow-600"
                  }`}
                >
                  {isPerfectMatch(project)
                    ? "Perfect match"
                    : `Partial match · ${project.matched_count}/${project.total_filters} filters matching`}
                </span>
              )}
          </div>

          {project.similarity !== null && (
            <span className="shrink-0 rounded-full bg-blue-500/10 px-2 py-1 text-xs text-blue-500">
              {(project.similarity * 100).toFixed(1)}% design similarity
            </span>
          )}
        </div>

        <p className="mt-2 line-clamp-2 text-sm text-(--muted-text)">
          {project.project_description || "No user provided project description"}
        </p>

        <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <Parameter label="Bedrooms" value={project.parameters?.bedrooms} />
          <Parameter label="Toilets" value={project.parameters?.toilets} />
          <Parameter label="Floors" value={project.parameters?.floors} />
          <Parameter
            label="Area"
            value={project.parameters?.area !== null && project.parameters?.area !== undefined
              ? `${project.parameters.area} sq ft`
              : null}
          />
        </div>

        <p className="mt-4 text-xs font-medium text-red-500">View project →</p>
      </Link>
    );
  }

  return (
    <section className="mt-10">
      {/* Header */}
      <div>
        <h3 className="text-xl font-semibold">Find Projects</h3>
        <p className="mt-1 text-sm text-(--muted-text)">
          Discover architectural projects using filters or natural language.
        </p>
      </div>

      {/* Search mode selector */}
      <div className="mt-5 inline-flex rounded-xl border border-(--border) bg-(--surface) p-1">
        <button
          type="button"
          onClick={() => changeMode("filters")}
          className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition ${
            mode === "filters"
              ? "bg-red-600 text-white"
              : "text-(--muted-text) hover:bg-(--surface-secondary)"
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filters
        </button>

        <button
          type="button"
          onClick={() => changeMode("natural")}
          className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition ${
            mode === "natural"
              ? "bg-red-600 text-white"
              : "text-(--muted-text) hover:bg-(--surface-secondary)"
          }`}
        >
          <MessageSquareText className="h-4 w-4" />
          Natural Language
        </button>
      </div>

      {/* Filter search */}
      {mode === "filters" && (
        <form
          onSubmit={handleFilterSearch}
          className="mt-5 rounded-xl border border-(--border) bg-(--surface) p-5"
        >
          <div>
            <h4 className="font-semibold">Project Parameters</h4>
            <p className="mt-1 text-sm text-(--muted-text)">
              Select the parameters you want. Leave fields empty to ignore them.
            </p>
          </div>

          {/* Area */}
          <div className="mt-6">
            <label className="mb-2 block text-sm font-medium">
              Area (sq ft)
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="number"
                min="0"
                max="10000"
                step="any"
                onInput={(e) => {
                  const input = e.currentTarget;

                  if (Number(input.value) > 10000) {
                    input.value = "10000";
                  }
                }}
                value={filters.areaMin}
                onChange={(event) =>
                  updateFilter("areaMin", event.target.value)
                }
                placeholder="Minimum area"
                className="w-full rounded-lg border border-(--border) bg-transparent px-3 py-3 text-sm text-(--app-text) outline-none focus:border-red-500"
              />

              <input
                type="number"
                min="0"
                max="10000"
                onInput={(e) => {
                  const input = e.currentTarget;

                  if (Number(input.value) > 10000) {
                    input.value = "10000";
                  }
                }}
                step="any"
                value={filters.areaMax}
                onChange={(event) =>
                  updateFilter("areaMax", event.target.value)
                }
                placeholder="Maximum area"
                className="w-full rounded-lg border border-(--border) bg-transparent px-3 py-3 text-sm text-(--app-text) outline-none focus:border-red-500"
              />
            </div>
          </div>

          {/* Bedrooms, toilets, floors */}
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <FilterSelect
              label="Bedrooms"
              value={filters.bedrooms}
              onChange={(value) => updateFilter("bedrooms", value)}
              options={["1", "2", "3", "4", "5", "6"]}
            />

            <FilterSelect
              label="Toilets"
              value={filters.toilets}
              onChange={(value) => updateFilter("toilets", value)}
              options={["1", "2", "3", "4", "5", "6"]}
            />

            <FilterSelect
              label="Floors"
              value={filters.floors}
              onChange={(value) => updateFilter("floors", value)}
              options={["1", "2", "3", "4", "5"]}
            />
          </div>

          {/* Plot dimensions */}
          <div className="mt-5">
            <label className="mb-2 block text-sm font-medium">
              Plot Dimensions (ft)
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="number"
                min="0"
                max="1000"
                step="any"
                value={filters.plotLength}
                onChange={(event) =>
                  updateFilter("plotLength", event.target.value)
                }
                placeholder="Plot length"
                className="w-full rounded-lg border border-(--border) bg-transparent px-3 py-3 text-sm text-(--app-text) outline-none focus:border-red-500"
              />

              <input
                type="number"
                min="0"
                max="1000"
                step="any"
                value={filters.plotWidth}
                onChange={(event) =>
                  updateFilter("plotWidth", event.target.value)
                }
                placeholder="Plot width"
                className="w-full rounded-lg border border-(--border) bg-transparent px-3 py-3 text-sm text-(--app-text) outline-none focus:border-red-500"
              />
            </div>
          </div>

          {/* Boolean filters */}
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <FilterSelect
              label="Vastu Compliance"
              value={filters.vastu}
              onChange={(value) => updateFilter("vastu", value)}
              options={["yes", "no"]}
              optionLabels={["Yes", "No"]}
            />

            <FilterSelect
              label="Parking"
              value={filters.parking}
              onChange={(value) => updateFilter("parking", value)}
              options={["yes", "no"]}
              optionLabels={["Available", "Not available"]}
            />
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setFilters(INITIAL_FILTERS);
                clearSearchState();
              }}
              className="rounded-lg border border-(--border) px-4 py-3 text-sm font-medium text-(--muted-text) transition hover:bg-(--surface-secondary)"
            >
              Clear filters
            </button>

            <button
              type="submit"
              disabled={loading}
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
                  Search Projects
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Natural language search */}
      {mode === "natural" && (
        <form onSubmit={handleNaturalSearch} className="mt-5">
          <div className="flex flex-col gap-3 rounded-xl border border-(--border) bg-(--surface) p-3 sm:flex-row">
            <div className="flex flex-1 items-center gap-3 px-2">
              <MessageSquareText className="h-5 w-5 shrink-0 text-(--muted-text)" />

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

          <p className="mt-2 text-xs text-(--muted-text)">
            Describe the layout, dimensions, features, or architectural style
            you&apos;re looking for.
          </p>
        </form>
      )}

      {/* Error */}
      {error && (
        <div className="mt-5 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-400">
          {error}
        </div>
      )}

      {/* Search interpretation */}
      {parsedQuery && (
        <div className="mt-6 rounded-xl border border-(--border) bg-(--surface) p-4">
          <p className="text-sm font-medium">
            {mode === "natural" ? "Search interpretation" : "Applied filters"}
          </p>

          {parsedQuery.filters.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {parsedQuery.filters.map((filter, index) => (
                <span
                  key={`${filter.field}-${index}`}
                  className="rounded-full bg-(--surface-secondary) px-3 py-1 text-xs text-(--app-text)"
                >
                  {filter.field} {filter.operator} {String(filter.value)}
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

      {/* Results */}
      {hasSearched && (
        <div className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <h4 className="text-lg font-semibold">Search Results</h4>

            <span className="text-sm text-(--muted-text)">
              {results.length} projects found
            </span>
          </div>

          {mode === "natural" && results.length >= 0 && (
            <div className="mb-5 rounded-xl border border-(--border) bg-(--surface) p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium">
                    Create a design from your search
                  </p>
                  <p className="mt-1 text-sm text-(--muted-text)">
                    Generate and preview a DXF based on your request.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateDesign}
                  disabled={generatingDesign || !query.trim()}
                  className="flex shrink-0 items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {generatingDesign ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  {generatingDesign
                    ? "Creating design…"
                    : "Create design (DXF)"}
                </button>
              </div>
              {designError && (
                <p role="alert" className="mt-3 text-sm text-red-400">
                  {designError}
                </p>
              )}
            </div>
          )}

          {results.length === 0 ? (
            <div className="rounded-xl border border-dashed border-(--border) bg-(--surface) px-6 py-12 text-center">
              <FolderOpen className="mx-auto h-8 w-8 text-(--muted-text)" />
              <p className="mt-3 font-medium">No matching projects</p>
              <p className="mt-1 text-sm text-(--muted-text)">
                Try changing your search criteria.
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {perfectMatches.length > 0 && (
                <section>
                  <h5 className="mb-3 text-base font-semibold">Perfect matches</h5>
                  <div className="grid gap-4 md:grid-cols-2">
                    {perfectMatches.map(renderProjectCard)}
                  </div>
                </section>
              )}

              {similarResults.length > 0 && (
                <section>
                  <h5 className="mb-3 text-base font-semibold">Similar results</h5>
                  <div className="grid gap-4 md:grid-cols-2">
                    {similarResults.map(renderProjectCard)}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {showDesignDetails && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !generatingDesign) {
              setShowDesignDetails(false);
            }
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="design-details-title"
            onSubmit={handleDesignDetailsSubmit}
            className="my-auto w-full max-w-lg space-y-5 rounded-2xl border border-(--border) bg-(--surface) p-6 shadow-2xl"
          >
            <div>
              <h3 id="design-details-title" className="text-xl font-semibold">
                A few details for your design
              </h3>
              <p className="mt-1 text-sm text-(--muted-text)">
                Add the missing plot dimensions and room count to continue.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium">
                Plot length (ft)
                <input
                  autoFocus
                  type="number"
                  min="0.1"
                  step="any"
                  required
                  value={designParameters.length}
                  onChange={(event) => setDesignParameters((previous) => ({ ...previous, length: event.target.value }))}
                  className="mt-2 w-full rounded-lg border border-(--border) bg-(--app-bg) px-3 py-3 font-normal outline-none focus:border-red-500"
                />
              </label>
              <label className="text-sm font-medium">
                Plot width (ft)
                <input
                  type="number"
                  min="0.1"
                  step="any"
                  required
                  value={designParameters.width}
                  onChange={(event) => setDesignParameters((previous) => ({ ...previous, width: event.target.value }))}
                  className="mt-2 w-full rounded-lg border border-(--border) bg-(--app-bg) px-3 py-3 font-normal outline-none focus:border-red-500"
                />
              </label>
              <label className="text-sm font-medium sm:col-span-2">
                Number of bedrooms / rooms
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={designParameters.rooms}
                  onChange={(event) => setDesignParameters((previous) => ({ ...previous, rooms: event.target.value }))}
                  className="mt-2 w-full rounded-lg border border-(--border) bg-(--app-bg) px-3 py-3 font-normal outline-none focus:border-red-500"
                />
              </label>
            </div>

            {designError && <p role="alert" className="text-sm text-red-400">{designError}</p>}

            <div className="flex justify-end gap-3 border-t border-(--border) pt-4">
              <button
                type="button"
                disabled={generatingDesign}
                onClick={() => setShowDesignDetails(false)}
                className="rounded-lg border border-(--border) px-4 py-2 text-sm font-medium hover:bg-(--surface-secondary) disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generatingDesign}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {generatingDesign && <Loader2 className="h-4 w-4 animate-spin" />}
                {generatingDesign ? "Creating design…" : "Create design"}
              </button>
            </div>
          </form>
        </div>
      )}

      {generatedDxf && (
        <DxfViewerModal
          file={generatedDxf.file}
          filename={generatedDxf.filename}
          design={generatedDxf.design}
          onClose={() => setGeneratedDxf(null)}
        />
      )}
    </section>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  optionLabels,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  optionLabels?: string[];
}) {
  return (
    <div>
      <label className="mb-2 block text-sm font-medium">{label}</label>

      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-lg border border-(--border) bg-(--surface) px-3 py-3 text-sm text-(--app-text) outline-none focus:border-red-500"
      >
        <option value="">Any</option>

        {options.map((option, index) => (
          <option key={option} value={option}>
            {optionLabels?.[index] ?? option}
          </option>
        ))}
      </select>
    </div>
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
