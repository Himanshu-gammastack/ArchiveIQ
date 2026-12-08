
import { readFile } from "node:fs/promises";
import DxfParser from "dxf-parser";

interface DxfEntity {
  type?: string;
  layer?: string;
  text?: string;
  string?: string;
}

interface ParsedDxf {
  entities?: DxfEntity[];
  tables?: {
    layer?: {
      layers?: Record<string, unknown>;
    };
  };
  header?: Record<string, unknown>;
}

export interface DxfExtractionResult {
  entityCount: number;
  entityTypes: Record<string, number>;
  layers: string[];
  layerCounts: Record<string, number>;
  textLabels: string[];
  units: unknown;
}

export async function extractDXF(
  filePath: string,
): Promise<DxfExtractionResult> {
  const fileContent = await readFile(filePath, "utf-8");

  if (!fileContent.trim()) {
    throw new Error("DXF file is empty.");
  }

  const parser = new DxfParser();

  let dxf: ParsedDxf;

  try {
    dxf = parser.parse(fileContent) as ParsedDxf;
  } catch (error) {
    throw new Error(
      `Failed to parse DXF: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
    );
  }

  const entities = dxf.entities || [];

  const entityTypes: Record<string, number> = {};
  const layerCounts: Record<string, number> = {};
  const textLabels: string[] = [];

  for (const entity of entities) {
    const type = entity.type || "UNKNOWN";
    const layer = entity.layer || "0";

    entityTypes[type] = (entityTypes[type] || 0) + 1;
    layerCounts[layer] = (layerCounts[layer] || 0) + 1;

    const text = entity.text || entity.string;

    if (
      text &&
      ["TEXT", "MTEXT", "ATTRIB", "ATTDEF"].includes(type)
    ) {
      const cleanedText = text.trim();

      if (cleanedText) {
        textLabels.push(cleanedText);
      }
    }
  }

  const layers = Object.keys(
    dxf.tables?.layer?.layers || {},
  );

  return {
    entityCount: entities.length,
    entityTypes,
    layers,
    layerCounts,
    textLabels,
    units: dxf.header?.$INSUNITS ?? null,
  };
}
