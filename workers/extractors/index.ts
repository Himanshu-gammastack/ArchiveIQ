import path from "node:path";

import { extractPDF } from "./pdf-extractor";
import { extractDXF } from "./dxf-extractor";
import { extractGLTF } from "./gltf-extractor";
import { extractOBJ } from "./obj-extractor";
import { extractSTL } from "./stl-extractor";
import { extractIFC } from "./ifc-extractor";
import { extractSTEP } from "./step-extractor";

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
        extractedData = await extractPDF(filePath, outputDirectory);
        break;

      case ".png":
      case ".jpg":
      case ".jpeg":
      case ".webp":
        extractedData = null;
        break;

      case ".dxf":
        extractedData = await extractDXF(filePath, outputDirectory);
        break;

      case ".glb":
      case ".gltf":
        extractedData = await extractGLTF(filePath, outputDirectory);
        break;

      case ".obj":
        extractedData = await extractOBJ(filePath, outputDirectory);
        break;

      case "stl":
        extractedData = await extractSTL(filePath, outputDirectory);
        break;

      case "ifc":
        extractedData = await extractIFC(filePath, outputDirectory);
        break;
      case "step":
        extractedData = await extractSTEP(filePath, outputDirectory);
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
        error instanceof Error ? error.message : "Unknown extraction error",
    };
  }
}
