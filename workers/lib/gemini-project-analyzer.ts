import { GoogleGenAI } from "@google/genai";
import { readFile } from "node:fs/promises";
import { normalizeProjectAnalysis } from "./normalize-project-analysis";
import type { ProjectAnalysisInput } from "./build-project-analysis-input";

const MODEL_CHAIN = [
  // "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
];

const retryOptions = {
  attempts: 2,
  initialDelay: 2,
  maxDelay: 30,
};

const SCHEMA = `{
  "parameters": {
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
  },
  "design_description": ""
}`;

function buildPrompt(input: ProjectAnalysisInput): string {
  return `You are an expert architectural plan analyst.

You receive multiple images and extracted text belonging to ONE residential building project.

Return ONE consolidated JSON object following this exact structure:

${SCHEMA}

RULES:
- Use null when a value is unknown or unclear.
- NEVER guess or estimate missing values.
- Prefer exact numerical values from extracted text and drawing labels.
- Plot length and width must be in feet.
- Built-up area must be in square feet. If the source gives sq m, convert (1 sq m = 10.7639 sq ft).
- Bedrooms, toilets and floors must be integers.
- vastu_compliant must be true, false or null.
- parking must be true, false or null.
- plot area, built-up area, Carpet Area etc are all part of area parameter so in case of any of these available put that in area field and if multiple are present then tak the maximum numeric area value.
- Do not invent dimensions from visual proportions.
- Describe architectural style, layout, facade materials and notable features using available evidence only.
- Consider all images and extracted text as parts of the same project.
- multiple file format like 3D models, CAD files are normalized to image format.

PROJECT:
${input.project.name}

PROJECT DESCRIPTION:
${input.project.description || "Not provided"}

EXTRACTED TEXT:
<<<
${input.extractedText.join("\n\n") || "(No embedded text available. Analyze the images.)"}
>>>

Return ONLY valid JSON. No markdown or commentary.`;
}

export async function analyzeProjectWithGemini(input: ProjectAnalysisInput) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing.");
  }

  const ai = new GoogleGenAI({ apiKey });

  console.log("\n========== GEMINI ANALYSIS ==========");
  console.log("Project:", input.project.name);
  console.log("Extracted text length:", input.extractedText.join("\n").length);
  console.log("Visual inputs:", input.mediaFiles.length);

  const parts: Array<{
    text?: string;
    inlineData?: {
      mimeType: string;
      data: string;
    };
  }> = [{ text: buildPrompt(input) }];

  // Read and encode each image without modifying its contents.
  for (const [index, media] of input.mediaFiles.entries()) {
    console.log(`Preparing image ${index + 1}/${input.mediaFiles.length}`);

    const buffer = await readFile(media.filePath);

    parts.push({
      inlineData: {
        mimeType: media.mimeType,
        data: buffer.toString("base64"),
      },
    });
  }

  console.log("All visual inputs prepared.");
  console.log("Total visual inputs:", parts.length - 1);

  let lastError: unknown;

  for (const model of MODEL_CHAIN) {
    console.log(`\nTrying Gemini model: ${model}`);

    try {
      const startedAt = performance.now();

      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts,
          },
        ],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
          httpOptions: {
            timeout: 300_000,
            retryOptions,
          },
        },
      });

      console.log(
        `${model} completed in ${((performance.now() - startedAt) / 1000).toFixed(2)} seconds`,
      )
      const responseText = response.text;

      if (!responseText) {
        throw new Error("Gemini returned an empty response.");
      }

      const parsedResponse = JSON.parse(responseText);

      const normalizedResponse = normalizeProjectAnalysis(parsedResponse);

      console.log("Gemini JSON parsed and normalized successfully.");

      return normalizedResponse;
      
    } catch (error) {
      lastError = error;

      console.error(`${model} failed:`, error);
      console.log("Moving to the next model...");
    }
  }

  throw new Error(
    `All Gemini models failed. Last error: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}
