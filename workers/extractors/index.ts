
import path from "node:path";

import { extractPDF } from "./pdf-extractor";
import { extractImage } from "./image-extractor";
import { extractDXF } from "./dxf-extractor";
import { extractGLTF } from "./gltf-extractor";
import { extractOBJ } from "./obj-extractor";
import { extractSTL } from "./stl-extractor";

import { getFileCategory } from "../lib/file-types";

export interface ExtractedProjectFile {
  fileName: string;
  category: string;
  extractionStatus: "completed" | "failed" | "unsupported";
  extractedData?: unknown;
  error?: string;
}

export async function extractProjectFile(
  filePath: string,
  outputDirectory: string,
): Promise<ExtractedProjectFile> {
  const fileName = path.basename(filePath);
  const extension = path.extname(fileName).toLowerCase();

  const category = getFileCategory(fileName);

  try {
    let extractedData: unknown;

    switch (extension) {
      case ".pdf":
        extractedData = await extractPDF(filePath);
        break;

      case ".png":
      case ".jpg":
      case ".jpeg":
      case ".webp":
        extractedData = await extractImage(filePath, outputDirectory);
        break;

      case ".dxf":
        extractedData = await extractDXF(filePath);
        break;

      case ".glb":
      case ".gltf":
        extractedData = await extractGLTF(filePath);
        break;

      case ".obj":
        extractedData = await extractOBJ(filePath);
        break;

      case ".stl":
        extractedData = await extractSTL(filePath);
        break;

      default:
        return {
          fileName,
          category,
          extractionStatus: "unsupported",
          error: `No extractor implemented for ${extension || "unknown extension"}`,
        };
    }

    return {
      fileName,
      category,
      extractionStatus: "completed",
      extractedData,
    };
  } catch (error) {
    return {
      fileName,
      category,
      extractionStatus: "failed",
      error:
        error instanceof Error
          ? error.message
          : "Unknown extraction error",
    };
  }
}
