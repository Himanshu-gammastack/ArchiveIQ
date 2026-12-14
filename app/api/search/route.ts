
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { parseSearchQuery } from "@/lib/search/query-parser";
import { generateSearchQueryEmbedding } from "@/workers/lib/embedding";

const FilterSchema = z
  .object({
    field: z.enum([
      "area",
      "plot.length",
      "plot.width",
      "bedrooms",
      "toilets",
      "floors",
      "vastu_compliant",
      "parking",
    ]),
    operator: z.enum(["eq", "lt", "lte", "gt", "gte", "between"]),
    value: z.union([z.number().finite(), z.boolean()]),
    value_to: z.number().finite().optional(),
  })
  .superRefine((filter, ctx) => {
    const booleanField =
      filter.field === "vastu_compliant" ||
      filter.field === "parking";

    if (booleanField) {
      if (filter.operator !== "eq" || typeof filter.value !== "boolean") {
        ctx.addIssue({
          code: "custom",
          message: "Boolean fields only support eq with a boolean value.",
        });
      }

      if (filter.value_to !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "value_to is not allowed for boolean fields.",
        });
      }

      return;
    }

    if (typeof filter.value !== "number") {
      ctx.addIssue({
        code: "custom",
        message: "Numeric fields require numeric values.",
      });
      return;
    }

    if (filter.operator === "between") {
      if (
        filter.value_to === undefined ||
        filter.value_to <= filter.value
      ) {
        ctx.addIssue({
          code: "custom",
          message: "between requires value_to greater than value.",
        });
      }
    } else if (filter.value_to !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "value_to is only allowed with between.",
      });
    }
  });

const SearchRequestSchema = z
  .object({
    mode: z.enum(["filters", "natural"]).optional(),
    query: z.string().trim().min(1).max(1000).optional(),
    filters: z.array(FilterSchema).optional(),
    limit: z.number().int().min(1).max(100).optional().default(20),
    offset: z.number().int().min(0).optional().default(0),
  })
  .superRefine((data, ctx) => {
    const mode =
      data.mode ?? (data.filters !== undefined ? "filters" : "natural");

    if (mode === "natural" && !data.query) {
      ctx.addIssue({
        code: "custom",
        path: ["query"],
        message: "A search query is required.",
      });
    }

    if (mode === "filters" && (!data.filters || data.filters.length === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["filters"],
        message: "At least one filter is required.",
      });
    }
  });

export async function POST(request: NextRequest) {
  try {
    // 1. Authenticate user.
    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // 2. Validate request.
    const body = await request.json();
    const validation = SearchRequestSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid search request.",
          details: validation.error.flatten(),
        },
        { status: 400 }
      );
    }

    const {
      mode: requestedMode,
      query,
      filters: suppliedFilters,
      limit,
      offset,
    } = validation.data;

    const mode =
      requestedMode ?? (suppliedFilters !== undefined ? "filters" : "natural");

    let filters = [];
    let semantic_query = "";

    // 3. Prepare search criteria.
    if (mode === "filters") {
      // Direct filters: no Gemini or embedding model.
      filters = suppliedFilters ?? [];
    } else {
      // Natural language: parse using Gemini.
      const parsedQuery = await parseSearchQuery(query!);

      filters = parsedQuery.filters;
      semantic_query = parsedQuery.semantic_query;
    }

    if (filters.length === 0 && !semantic_query.trim()) {
      return NextResponse.json(
        {
          error: "Could not identify searchable criteria from the request.",
        },
        { status: 400 }
      );
    }

    // 4. Generate embedding only when semantic search is required.
    let queryEmbedding: number[] | null = null;

    if (semantic_query.trim()) {
      queryEmbedding = await generateSearchQueryEmbedding(semantic_query);
    }

    const embeddingVector = queryEmbedding
      ? `[${queryEmbedding.join(",")}]`
      : null;

    // 5. Execute the shared database search.
    const { data, error } = await supabase.rpc("search_projects_soft", {
      p_filters: filters,
      p_query_embedding: embeddingVector,
      p_limit: limit,
      p_offset: offset,
    });

    if (error) {
      console.error("Project search RPC error:", error);

      return NextResponse.json(
        { error: "Failed to search projects." },
        { status: 500 }
      );
    }

    // 6. Return results.
    return NextResponse.json({
      mode,
      query: query ?? null,
      parsed_query: {
        filters,
        semantic_query,
      },
      count: data?.length ?? 0,
      results: data ?? [],
    });
  } catch (error) {
    console.error("Search API error:", error);

    return NextResponse.json(
      { error: "An unexpected error occurred during search." },
      { status: 500 }
    );
  }
}
