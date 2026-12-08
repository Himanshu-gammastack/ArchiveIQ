import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import DxfParser from "dxf-parser";
import sharp from "sharp";

interface DxfPoint {
  x?: number;
  y?: number;
  z?: number;
}

interface DxfVertex {
  x?: number;
  y?: number;
  position?: DxfPoint;
}

interface DxfEntity {
  type?: string;
  layer?: string;
  text?: string;
  string?: string;

  startPoint?: DxfPoint;
  endPoint?: DxfPoint;
  position?: DxfPoint;
  center?: DxfPoint;
  vertices?: DxfVertex[];

  radius?: number;
  startAngle?: number;
  endAngle?: number;
  shape?: boolean;
  closed?: boolean;

  [key: string]: unknown;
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

  renderedImage: {
    imagePath: string;
    mimeType: "image/png";
  };
}

interface RenderPrimitive {
  points: { x: number; y: number }[];
  closed?: boolean;
}

const CANVAS_SIZE = 1800;
const PADDING = 80;

function getPoint(value: unknown): { x: number; y: number } | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const point = value as Record<string, unknown>;

  const x = Number(point.x);
  const y = Number(point.y);

  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  return { x, y };
}

function getVertices(entity: DxfEntity) {
  if (!Array.isArray(entity.vertices)) {
    return [];
  }

  return entity.vertices
    .map((vertex) => {
      const point = getPoint(vertex.position) ?? getPoint(vertex);
      return point;
    })
    .filter((point): point is { x: number; y: number } => point !== null);
}

function sampleArc(
  center: { x: number; y: number },
  radius: number,
  startAngle: number,
  endAngle: number,
) {
  let end = endAngle;

  // DXF ARC entities are normally defined counter-clockwise.
  while (end < startAngle) {
    end += Math.PI * 2;
  }

  const angleDifference = end - startAngle;

  const steps = Math.max(16, Math.ceil((angleDifference / (Math.PI * 2)) * 64));

  const points: { x: number; y: number }[] = [];

  for (let i = 0; i <= steps; i++) {
    const angle = startAngle + (angleDifference * i) / steps;

    points.push({
      x: center.x + radius * Math.cos(angle),
      y: center.y + radius * Math.sin(angle),
    });
  }

  return points;
}

function buildPrimitives(entities: DxfEntity[]) {
  const primitives: RenderPrimitive[] = [];
  const labels: {
    text: string;
    position: { x: number; y: number };
  }[] = [];

  const supportedTypes = new Set([
    "LINE",
    "LWPOLYLINE",
    "POLYLINE",
    "CIRCLE",
    "ARC",
    "POINT",
    "TEXT",
    "MTEXT",
    "ATTRIB",
    "ATTDEF",
  ]);

  for (const entity of entities) {
    const type = (entity.type || "").toUpperCase();

    if (!supportedTypes.has(type)) {
      continue;
    }

    if (type === "LINE") {
      const start = getPoint(entity.startPoint);
      const end = getPoint(entity.endPoint);

      if (start && end) {
        primitives.push({
          points: [start, end],
        });
      }
    }

    if (type === "LWPOLYLINE" || type === "POLYLINE") {
      const vertices = getVertices(entity);

      if (vertices.length >= 2) {
        primitives.push({
          points: vertices,
          closed: entity.shape === true || entity.closed === true,
        });
      }
    }

    if (type === "CIRCLE") {
      const center = getPoint(entity.center);
      const radius = Number(entity.radius);

      if (center && Number.isFinite(radius) && radius > 0) {
        primitives.push({
          points: sampleArc(center, radius, 0, Math.PI * 2),
          closed: true,
        });
      }
    }

    if (type === "ARC") {
      const center = getPoint(entity.center);
      const radius = Number(entity.radius);
      const startAngle = Number(entity.startAngle);
      const endAngle = Number(entity.endAngle);

      if (
        center &&
        Number.isFinite(radius) &&
        radius > 0 &&
        Number.isFinite(startAngle) &&
        Number.isFinite(endAngle)
      ) {
        primitives.push({
          points: sampleArc(center, radius, startAngle, endAngle),
        });
      }
    }

    if (type === "POINT") {
      const point = getPoint(entity.position);

      if (point) {
        primitives.push({
          points: [
            { x: point.x - 0.5, y: point.y },
            { x: point.x + 0.5, y: point.y },
            { x: point.x, y: point.y - 0.5 },
            { x: point.x, y: point.y + 0.5 },
          ],
        });
      }
    }

    if (["TEXT", "MTEXT", "ATTRIB", "ATTDEF"].includes(type)) {
      const text = String(entity.text || entity.string || "").trim();
      const position = getPoint(entity.startPoint) ?? getPoint(entity.position);

      if (text && position) {
        labels.push({ text, position });
      }
    }
  }

  return { primitives, labels };
}

async function renderDXF(
  entities: DxfEntity[],
  outputDirectory: string,
  filename: string,
): Promise<string> {
  const { primitives, labels } = buildPrimitives(entities);

  const allPoints = [
    ...primitives.flatMap((primitive) => primitive.points),
    ...labels.map((label) => label.position),
  ];

  if (allPoints.length === 0) {
    throw new Error("No supported drawing geometry found for DXF rendering.");
  }

  let minX = Math.min(...allPoints.map((point) => point.x));
  let maxX = Math.max(...allPoints.map((point) => point.x));
  let minY = Math.min(...allPoints.map((point) => point.y));
  let maxY = Math.max(...allPoints.map((point) => point.y));

  // Prevent division by zero for drawings with zero width or height.
  if (maxX - minX < 0.001) {
    minX -= 1;
    maxX += 1;
  }

  if (maxY - minY < 0.001) {
    minY -= 1;
    maxY += 1;
  }

  const drawingWidth = maxX - minX;
  const drawingHeight = maxY - minY;

  const scale = Math.min(
    (CANVAS_SIZE - PADDING * 2) / drawingWidth,
    (CANVAS_SIZE - PADDING * 2) / drawingHeight,
  );

  const offsetX = (CANVAS_SIZE - drawingWidth * scale) / 2;

  const offsetY = (CANVAS_SIZE - drawingHeight * scale) / 2;

  const toSvg = (point: { x: number; y: number }) => ({
    x: offsetX + (point.x - minX) * scale,
    y: CANVAS_SIZE - offsetY - (point.y - minY) * scale,
  });

  const svgElements: string[] = [];

  for (const primitive of primitives) {
    const points = primitive.points.map(toSvg);

    if (points.length === 0) continue;

    const pathData = points
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`,
      )
      .join(" ");

    svgElements.push(`
      <path
        d="${pathData}${primitive.closed ? " Z" : ""}"
        fill="none"
        stroke="#111827"
        stroke-width="1.5"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
    `);
  }

  for (const label of labels) {
    const position = toSvg(label.position);

    const escapedText = label.text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");

    svgElements.push(`
      <text
        x="${position.x}"
        y="${position.y}"
        font-size="12"
        fill="#2563eb"
      >${escapedText}</text>
    `);
  }

  const svg = `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="${CANVAS_SIZE}"
      height="${CANVAS_SIZE}"
      viewBox="0 0 ${CANVAS_SIZE} ${CANVAS_SIZE}"
    >
      <rect
        width="100%"
        height="100%"
        fill="#ffffff"
      />
      ${svgElements.join("\n")}
    </svg>
  `;

  await mkdir(outputDirectory, { recursive: true });

  const imagePath = path.join(outputDirectory, `${filename}-render.png`);

  await sharp(Buffer.from(svg)).png().toFile(imagePath);

  return imagePath;
}

export async function extractDXF(
  filePath: string,
  outputDirectory: string,
): Promise<DxfExtractionResult> {
  const fileContent = await readFile(filePath, "utf-8");

  if (!fileContent.trim()) {
    throw new Error("DXF file is empty.");
  }

  const parser = new DxfParser();

  let dxf: ParsedDxf;

  try {
    const parsed = parser.parse(fileContent);

    if (!parsed) {
      throw new Error("DXF parser returned an empty result.");
    }

    dxf = parsed as unknown as ParsedDxf;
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

    if (text && ["TEXT", "MTEXT", "ATTRIB", "ATTDEF"].includes(type)) {
      const cleanedText = text.trim();

      if (cleanedText) {
        textLabels.push(cleanedText);
      }
    }
  }

  const layers = Object.keys(dxf.tables?.layer?.layers || {});

  console.log("Rendering DXF drawing...");

  const imagePath = await renderDXF(
    entities,
    outputDirectory,
    path.parse(filePath).name,
  );

  const layerEntityCounts: Record<string, Record<string, number>> = {};

  for (const entity of dxf.entities ?? []) {
    const layer = entity.layer || "0";
    const type = entity.type || "UNKNOWN";

    if (!layerEntityCounts[layer]) {
      layerEntityCounts[layer] = {};
    }

    layerEntityCounts[layer][type] = (layerEntityCounts[layer][type] || 0) + 1;
  }

  console.log(
    "ENTITY COUNTS BY LAYER:",
    JSON.stringify(layerEntityCounts, null, 2),
  );

  console.log("DXF drawing rendered:", imagePath);

  return {
    entityCount: entities.length,
    entityTypes,
    layers,
    layerCounts,
    textLabels,
    units: dxf.header?.$INSUNITS ?? null,

    renderedImage: {
      imagePath,
      mimeType: "image/png",
    },
  };
}
