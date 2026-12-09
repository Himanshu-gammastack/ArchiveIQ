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
      (file) => file.name === result.fileName,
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

      if (typeof cadData.units === "number" && DXF_UNITS[cadData.units]) {
        metadata.push(`Drawing units are ${DXF_UNITS[cadData.units]}.`);
      }

      if (cadData.layers?.length) {
        metadata.push(`Drawing layers include ${cadData.layers.join(", ")}.`);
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

    if (result.category === "3d") {
      const modelData = result.extractedData as {
        // GLTF/GLB fields
        nodeCount?: number;
        meshCount?: number;
        materialCount?: number;
        materials?: string[];
        meshes?: {
          name: string;
          primitiveCount?: number;
          vertexCount?: number;
          vertices?: number;
          triangleCount?: number;
          triangles?: number;
          materials: string[];
          bounds?: {
            min: number[] | null;
            max: number[] | null;
          } | null;
        }[];

        modelBounds?: {
          min: number[] | null;
          max: number[] | null;
        } | null;

        // OBJ fields
        vertexCount?: number;
        triangleCount?: number;
        bounds?: {
          min: number[];
          max: number[];
        } | null;

        // Rendered views shared by GLTF and OBJ
        renderedViews?: {
          name: string;
          imagePath: string;
          mimeType: string;
        }[];

        // IFC fields
        schema?: string;
        elementCount?: number;
        elementTypeCounts?: Record<string, number>;

        storeys?: {
          name: string;
          description: string;
          expressID: number;
        }[];

        elements?: {
          expressID: number;
          type: string;
          globalId: string;
          name: string;
          description: string;
          objectType: string;
        }[];
        // STEP/STP fields
        format?: string;
        unit?: string;
        faceCount?: number;

        assembly?: {
          name: string;
          meshIndexes: number[];
          children: {
            name: string;
            meshIndexes: number[];
            children: unknown[];
          }[];
        };
      };

      const metadata: string[] = [];

      if (modelData.schema) {
        metadata.push(`IFC schema: ${modelData.schema}`);
      }

      if (modelData.elementCount !== undefined) {
        metadata.push(`Total IFC building elements: ${modelData.elementCount}`);
      }

      if (modelData.elementTypeCounts) {
        metadata.push(
          "IFC element type counts: " +
            Object.entries(modelData.elementTypeCounts)
              .map(([type, count]) => `${type}: ${count}`)
              .join(", "),
        );
      }

      if (modelData.storeys?.length) {
        metadata.push(
          "Building storeys:\n" +
            modelData.storeys
              .map(
                (storey) =>
                  `Storey: ${storey.name}; Description: ${storey.description}`,
              )
              .join("\n"),
        );
      }

      if (modelData.elements?.length) {
        metadata.push(
          "IFC element details:\n" +
            modelData.elements
              .map((element) =>
                [
                  `Type: ${element.type}`,
                  `Name: ${element.name}`,
                  `Description: ${element.description}`,
                  `Object type: ${element.objectType}`,
                  `Global ID: ${element.globalId}`,
                ].join("; "),
              )
              .join("\n"),
        );
      }

      metadata.push(
        `Meshes: ${modelData.meshCount ?? modelData.meshes?.length ?? 0}`,
      );

      if (modelData.nodeCount !== undefined) {
        metadata.push(`Nodes: ${modelData.nodeCount}`);
      }

      if (modelData.materialCount !== undefined) {
        metadata.push(`Materials: ${modelData.materialCount}`);
      }

      if (modelData.vertexCount !== undefined) {
        metadata.push(`Total vertices: ${modelData.vertexCount}`);
      }

      if (modelData.triangleCount !== undefined) {
        metadata.push(`Total triangles: ${modelData.triangleCount}`);
      }

      const overallBounds = modelData.modelBounds ?? modelData.bounds;

      if (overallBounds?.min && overallBounds.max) {
        metadata.push(
          `Overall model bounds: minimum ${overallBounds.min.join(", ")}, maximum ${overallBounds.max.join(", ")}`,
        );
      }

      for (const mesh of modelData.meshes ?? []) {
        const meshDetails = [
          `Mesh: ${mesh.name}`,
          `vertices: ${mesh.vertexCount ?? mesh.vertices ?? 0}`,
        ];

        if (mesh.primitiveCount !== undefined) {
          meshDetails.push(`primitives: ${mesh.primitiveCount}`);
        }

        if (mesh.triangleCount !== undefined || mesh.triangles !== undefined) {
          meshDetails.push(
            `triangles: ${mesh.triangleCount ?? mesh.triangles}`,
          );
        }

        meshDetails.push(`materials: ${mesh.materials?.join(", ") || "none"}`);

        metadata.push(meshDetails.join("; "));

        if (mesh.bounds?.min && mesh.bounds.max) {
          metadata.push(
            `Mesh bounds: minimum ${mesh.bounds.min.join(", ")}, maximum ${mesh.bounds.max.join(", ")}`,
          );
        }
      }

      if (modelData.materials?.length) {
        metadata.push(`Material names: ${modelData.materials.join(", ")}`);
      }

      if (metadata.length) {
        extractedText.push(metadata.join("\n"));
      }

      for (const view of modelData.renderedViews ?? []) {
        mediaFiles.push({
          filePath: view.imagePath,
          mimeType: view.mimeType,
        });
      }
      if (modelData.format === "step") {
        metadata.push("STEP MODEL METADATA");
        metadata.push(`Units: ${modelData.unit}`);

        if (modelData.faceCount !== undefined) {
          metadata.push(`BRep faces: ${modelData.faceCount}`);
        }

        if (modelData.assembly) {
          metadata.push(
            `Assembly structure: ${JSON.stringify(modelData.assembly)}`,
          );
        }
      }
    }
  }

  return {
    project,
    extractedText,
    mediaFiles,
  };
}
