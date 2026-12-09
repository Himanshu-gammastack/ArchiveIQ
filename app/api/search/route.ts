
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { parseSearchQuery } from "@/workers/lib/search/query-parser";
import { generateSearchQueryEmbedding } from "@/workers/lib/embedding";

const SearchRequestSchema = z.object({
  query: z.string().trim().min(1).max(1000),
  limit: z.number().int().min(1).max(100).optional().default(20),
  offset: z.number().int().min(0).optional().default(0),
});

export async function POST(request: NextRequest) {
  try {
    // 1. Authenticate the user.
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

    // 2. Validate the request.
    const body = await request.json();
    const validation = SearchRequestSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid search request",
          details: validation.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { query, limit, offset } = validation.data;

    // 3. Parse the natural-language query.
    const parsedQuery = await parseSearchQuery(query);

    const { filters, semantic_query } = parsedQuery;

    if (filters.length === 0 && !semantic_query.trim()) {
      return NextResponse.json(
        {
          error: "Could not identify searchable criteria from the query.",
        },
        { status: 400 }
      );
    }

    // 4. Generate an embedding only when semantic search is needed.
    let queryEmbedding: number[] | null = null;

    if (semantic_query.trim()) {
      queryEmbedding =
        await generateSearchQueryEmbedding(semantic_query);
    }

    // 5. Convert the embedding to pgvector's expected string format.
    const embeddingVector = queryEmbedding
      ? `[${queryEmbedding.join(",")}]`
      : null;

    // 6. Execute hybrid search through the PostgreSQL function.
    const { data, error } = await supabase.rpc("search_projects", {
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

    // 7. Return the results.
    return NextResponse.json({
      query,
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
