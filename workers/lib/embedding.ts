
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
  const { parameters, design_description } = analysis;

  const lines = [
    "Architectural project",
    `Plot length: ${parameters.plot.length ?? "Unknown"} feet`,
    `Plot width: ${parameters.plot.width ?? "Unknown"} feet`,
    `Built-up area: ${parameters.area ?? "Unknown"} square feet`,
    `Bedrooms: ${parameters.bedrooms ?? "Unknown"}`,
    `Toilets: ${parameters.toilets ?? "Unknown"}`,
    `Floors: ${parameters.floors ?? "Unknown"}`,
    `Vastu compliant: ${
      parameters.vastu_compliant === null
        ? "Unknown"
        : parameters.vastu_compliant
          ? "Yes"
          : "No"
    }`,
    `Parking: ${
      parameters.parking === null
        ? "Unknown"
        : parameters.parking
          ? "Yes"
          : "No"
    }`,
    `Design description: ${design_description || "Not available"}`,
  ];

  return lines.join("\n");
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
 * Generates the single embedding stored for an entire project.
 */
export async function generateProjectEmbedding(
  analysis: NormalizedProjectAnalysis
): Promise<number[]> {
  const embeddingText = buildProjectEmbeddingText(analysis);

  return generateEmbedding(embeddingText);
}
