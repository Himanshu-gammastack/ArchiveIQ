
import path from "node:path";
import type { ExtractedProjectFile } from "../extractors";

interface DownloadedFile {
  name: string;
  localPath: string;
}

interface ProjectInfo {
  id: string;
  name: string;
  description: string | null;
}

interface MediaFile {
  filePath: string;
  mimeType: string;
}

export interface ProjectAnalysisInput {
  project: ProjectInfo;
  extractedText: string[];
  mediaFiles: MediaFile[];
}

const DXF_UNITS: Record<number, string> = {
  0: "unitless",
  1: "inches",
  2: "feet",
  3: "miles",
  4: "millimeters",
  5: "centimeters",
  6: "meters",
  7: "kilometers",
  8: "microinches",
  9: "mils",
  10: "yards",
  11: "angstroms",
  12: "nanometers",
  13: "microns",
  14: "decimeters",
  15: "decameters",
  16: "hectometers",
  17: "gigameters",
  18: "astronomical units",
  19: "light years",
  20: "parsecs",
};

export function buildProjectAnalysisInput(
  project: ProjectInfo,
  downloadedFiles: DownloadedFile[],
  extractionResults: ExtractedProjectFile[],
): ProjectAnalysisInput {
  const mediaFiles: MediaFile[] = [];
  const extractedText: string[] = [];

  for (const result of extractionResults) {
    if (result.extractionStatus !== "completed") {
      continue;
    }

    const originalFile = downloadedFiles.find(
      (file) => file.name === result.fileName
    );

    if (!originalFile) {
      continue;
    }

    // PDF: embedded text + rendered page images.
    if (result.category === "pdf") {
      const pdfData = result.extractedData as {
        pages?: { text: string }[];
        renderedPages?: {
          imagePath: string;
          mimeType: string;
        }[];
      };

      for (const page of pdfData.pages ?? []) {
        const text = page.text.trim();

        if (text) {
          extractedText.push(text);
        }
      }

      for (const page of pdfData.renderedPages ?? []) {
        mediaFiles.push({
          filePath: page.imagePath,
          mimeType: page.mimeType,
        });
      }
    }

    // Images: original image without additional processing.
    if (result.category === "image") {
      const extension = path.extname(result.fileName).toLowerCase();

      const mimeTypes: Record<string, string> = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
      };

      const mimeType = mimeTypes[extension];

      if (mimeType) {
        mediaFiles.push({
          filePath: originalFile.localPath,
          mimeType,
        });
      }
    }

    // CAD: extracted metadata and rendered drawing.
    if (result.category === "cad") {
      const cadData = result.extractedData as {
        textLabels?: string[];
        layers?: string[];
        units?: unknown;
        renderedImage?: {
          imagePath: string;
          mimeType: string;
        };
      };

      const metadata: string[] = [];

      if (
        typeof cadData.units === "number" &&
        DXF_UNITS[cadData.units]
      ) {
        metadata.push(
          `Drawing units are ${DXF_UNITS[cadData.units]}.`
        );
      }

      if (cadData.layers?.length) {
        metadata.push(
          `Drawing layers include ${cadData.layers.join(", ")}.`
        );
      }

      if (cadData.textLabels?.length) {
        metadata.push(cadData.textLabels.join("\n"));
      }

      if (metadata.length) {
        extractedText.push(metadata.join("\n"));
      }

      if (cadData.renderedImage?.imagePath) {
        mediaFiles.push({
          filePath: cadData.renderedImage.imagePath,
          mimeType: cadData.renderedImage.mimeType,
        });
      }
    }

    // 3D model metadata and rendered views will be added next.
  }

  return {
    project,
    extractedText,
    mediaFiles,
  };
}
