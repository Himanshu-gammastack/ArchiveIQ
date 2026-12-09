
import { pipeline } from "@huggingface/transformers";
import type { NormalizedProjectAnalysis } from "./normalize-project-analysis";

const MODEL_ID = "onnx-community/bge-m3-ONNX";
const EMBEDDING_DIMENSIONS = 1024;

type EmbeddingPipeline = Awaited<
  ReturnType<typeof pipeline<"feature-extraction">>
>;

let extractorPromise: Promise<EmbeddingPipeline> | null = null;

async function getExtractor(): Promise<EmbeddingPipeline> {
  if (!extractorPromise) {
    extractorPromise = pipeline("feature-extraction", MODEL_ID, {
      dtype: "q8",
    });
  }

  return extractorPromise;
}

/**
 * Creates a consistent text representation of the consolidated
 * architectural project analysis.
 *
 * Keep this formatting consistent when generating search-query
 * embeddings later.
 */
export function buildProjectEmbeddingText(
  analysis: NormalizedProjectAnalysis
): string {
  return analysis.design_description.trim();
}

/**
 * Generates one normalized 1024-dimensional embedding.
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  if (!text.trim()) {
    throw new Error("Cannot generate an embedding from empty text.");
  }

  const extractor = await getExtractor();

  const output = await extractor(text, {
    pooling: "cls",
    normalize: true,
  });

  const embedding = Array.from(output.data as Float32Array);

  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Invalid embedding dimensions: expected ${EMBEDDING_DIMENSIONS}, received ${embedding.length}.`
    );
  }

  if (!embedding.every(Number.isFinite)) {
    throw new Error("Embedding contains invalid numeric values.");
  }

  const magnitude = Math.sqrt(
    embedding.reduce((sum, value) => sum + value * value, 0)
  );

  if (Math.abs(magnitude - 1) > 0.01) {
    throw new Error(
      `Embedding is not normalized. Vector magnitude: ${magnitude}`
    );
  }

  return embedding;
}

/**
 * Generates one embedding for the project's design description.
 * Returns null when no design description is available.
 */
export async function generateProjectEmbedding(
  analysis: NormalizedProjectAnalysis
): Promise<number[] | null> {
  const embeddingText = buildProjectEmbeddingText(analysis);

  if (!embeddingText.trim()) {
    console.log(
      "Design description is empty. Skipping project embedding."
    );

    return null;
  }

  return generateEmbedding(embeddingText);
}

/**
 * Generates an embedding for the descriptive part of a search query.
 * Uses exactly the same BGE-M3 pipeline as project embeddings.
 */
export async function generateSearchQueryEmbedding(
  semanticQuery: string
): Promise<number[] | null> {
  const cleanedQuery = semanticQuery.trim();

  // Hard-filter-only searches do not need semantic embeddings.
  if (!cleanedQuery) {
    return null;
  }

  return generateEmbedding(cleanedQuery);
}