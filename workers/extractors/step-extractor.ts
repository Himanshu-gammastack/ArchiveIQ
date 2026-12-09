
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import sharp from "sharp";
import occtImportJs from "@sunbox/occt-import-js";

const require = createRequire(import.meta.url);

interface OCCTMesh {
  name: string;
  attributes: {
    position: { array: number[] };
    normal?: { array: number[] };
  };
  index: { array: number[] };
  color?: number[];
  brep_faces?: {
    first: number;
    last: number;
    color: number[] | null;
  }[];
}

interface OCCTNode {
  name: string;
  meshes?: number[];
  children?: OCCTNode[];
}

interface OCCTResult {
  success: boolean;
  root: OCCTNode;
  meshes: OCCTMesh[];
}

interface Bounds3D {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

interface RenderedView {
  name: string;
  imagePath: string;
  mimeType: "image/png";
}

export interface STEPExtractionResult {
  format: "step";
  unit: "millimeter";
  nodeCount: number;
  meshCount: number;
  solidCount: number;
  vertexCount: number;
  triangleCount: number;
  faceCount: number;
  bounds: Bounds3D | null;
  assembly: {
    name: string;
    meshIndexes: number[];
    children: STEPExtractionResult["assembly"][];
  };
  meshes: {
    name: string;
    vertexCount: number;
    triangleCount: number;
    faceCount: number;
    color: number[] | null;
  }[];
  renderedViews: RenderedView[];
}

const VIEW_DEFINITIONS = [
  { name: "front", direction: [0, 0, 1], up: [0, 1, 0] },
  { name: "back", direction: [0, 0, -1], up: [0, 1, 0] },
  { name: "left", direction: [-1, 0, 0], up: [0, 1, 0] },
  { name: "right", direction: [1, 0, 0], up: [0, 1, 0] },
  { name: "top", direction: [0, 1, 0], up: [0, 0, -1] },
  { name: "isometric", direction: [1, 1, 1], up: [0, 1, 0] },
] as const;

const IMAGE_WIDTH = 1200;
const IMAGE_HEIGHT = 900;
const IMAGE_PADDING = 90;

function normalize(vector: number[]): [number, number, number] {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;

  return [
    vector[0] / length,
    vector[1] / length,
    vector[2] / length,
  ];
}

function dot(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: number[], b: number[]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function buildAssemblyTree(node: OCCTNode): STEPExtractionResult["assembly"] {
  return {
    name: node.name || "Unnamed",
    meshIndexes: node.meshes ?? [],
    children: (node.children ?? []).map(buildAssemblyTree),
  };
}

function countNodes(node: OCCTNode): number {
  return 1 + (node.children ?? []).reduce(
    (total, child) => total + countNodes(child),
    0
  );
}

function calculateBounds(meshes: OCCTMesh[]): Bounds3D | null {
  const min: [number, number, number] = [
    Infinity,
    Infinity,
    Infinity,
  ];

  const max: [number, number, number] = [
    -Infinity,
    -Infinity,
    -Infinity,
  ];

  let foundVertex = false;

  for (const mesh of meshes) {
    const positions = mesh.attributes.position.array;

    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i];
      const y = positions[i + 1];
      const z = positions[i + 2];

      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z)
      ) {
        continue;
      }

      foundVertex = true;

      min[0] = Math.min(min[0], x);
      min[1] = Math.min(min[1], y);
      min[2] = Math.min(min[2], z);

      max[0] = Math.max(max[0], x);
      max[1] = Math.max(max[1], y);
      max[2] = Math.max(max[2], z);
    }
  }

  if (!foundVertex) return null;

  return {
    min,
    max,
    size: [
      max[0] - min[0],
      max[1] - min[1],
      max[2] - min[2],
    ],
  };
}

function colorToHex(color?: number[] | null): string {
  if (!color || color.length < 3) return "#a8afb8";

  const channels = color.slice(0, 3).map((value) => {
    const normalized = Math.max(0, Math.min(1, value));
    return Math.round(normalized * 255)
      .toString(16)
      .padStart(2, "0");
  });

  return `#${channels.join("")}`;
}

interface ProjectedTriangle {
  points: [number, number][];
  depth: number;
  color: string;
}

function renderView(
  meshes: OCCTMesh[],
  bounds: Bounds3D,
  direction: number[],
  upDirection: number[],
  outputPath: string
): Promise<void> {
  const forward = normalize(direction);
  const right = normalize(cross(forward, upDirection));
  const up = normalize(cross(right, forward));

  const center = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];

  const projected: {
    x: number;
    y: number;
    depth: number;
  }[] = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const mesh of meshes) {
    const positions = mesh.attributes.position.array;

    for (let i = 0; i < positions.length; i += 3) {
      const relative = [
        positions[i] - center[0],
        positions[i + 1] - center[1],
        positions[i + 2] - center[2],
      ];

      const x = dot(relative, right);
      const y = dot(relative, up);
      const depth = dot(relative, forward);

      projected.push({ x, y, depth });

      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }

  if (projected.length === 0) {
    throw new Error("STEP model contains no renderable vertices.");
  }

  const modelWidth = Math.max(maxX - minX, 0.000001);
  const modelHeight = Math.max(maxY - minY, 0.000001);

  const scale = Math.min(
    (IMAGE_WIDTH - IMAGE_PADDING * 2) / modelWidth,
    (IMAGE_HEIGHT - IMAGE_PADDING * 2) / modelHeight
  );

  const offsetX = IMAGE_WIDTH / 2 - ((minX + maxX) / 2) * scale;
  const offsetY = IMAGE_HEIGHT / 2 + ((minY + maxY) / 2) * scale;

  const triangles: ProjectedTriangle[] = [];

  let globalVertexOffset = 0;

  for (const mesh of meshes) {
    const positions = mesh.attributes.position.array;
    const indices = mesh.index.array;
    const baseColor = colorToHex(mesh.color);

    for (let i = 0; i + 2 < indices.length; i += 3) {
      const vertexIndexes = [
        indices[i],
        indices[i + 1],
        indices[i + 2],
      ];

      const vertices = vertexIndexes.map((index) => {
        const point = projected[globalVertexOffset + index];

        return {
          x: offsetX + point.x * scale,
          y: offsetY - point.y * scale,
          depth: point.depth,
        };
      });

      const face = mesh.brep_faces?.find(
        (item) => i >= item.first && i <= item.last
      );

      const color = face?.color
        ? colorToHex(face.color)
        : baseColor;

      triangles.push({
        points: vertices.map((vertex) => [
          vertex.x,
          vertex.y,
        ]) as [number, number][],
        depth:
          (vertices[0].depth +
            vertices[1].depth +
            vertices[2].depth) / 3,
        color,
      });
    }

    globalVertexOffset += positions.length / 3;
  }

  // Draw distant triangles first.
  triangles.sort((a, b) => a.depth - b.depth);

  const polygons = triangles.map((triangle) => {
    const points = triangle.points
      .map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`)
      .join(" ");

    return `<polygon points="${points}" fill="${triangle.color}" stroke="#343a40" stroke-width="0.45" stroke-linejoin="round"/>`;
  });

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg"
      width="${IMAGE_WIDTH}"
      height="${IMAGE_HEIGHT}"
      viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}">
      <rect width="100%" height="100%" fill="#ffffff"/>
      ${polygons.join("\n")}
    </svg>
  `;

  return sharp(Buffer.from(svg))
    .png()
    .toFile(outputPath)
    .then(() => undefined);
}

export async function extractSTEP(
  filePath: string,
  outputDirectory: string
): Promise<STEPExtractionResult> {
  await mkdir(outputDirectory, { recursive: true });

  const packageEntry = require.resolve("@sunbox/occt-import-js");
  const packageDirectory = path.dirname(packageEntry);

  const wasmPath = path.join(
    packageDirectory,
    "occt-import-js.wasm"
  );

  const wasmBinary = await readFile(wasmPath);

  const occt = await occtImportJs({
    wasmBinary: new Uint8Array(wasmBinary),
  });

  const fileContent = await readFile(filePath);

  const result = occt.ReadStepFile(
    new Uint8Array(fileContent),
    {
      linearUnit: "millimeter",
      linearDeflectionType: "bounding_box_ratio",
      linearDeflection: 0.001,
      angularDeflection: 0.5,
    }
  ) as OCCTResult;

  if (!result.success || !result.root || !result.meshes) {
    throw new Error("OpenCascade failed to import the STEP file.");
  }

  const meshes = result.meshes;

  const vertexCount = meshes.reduce(
    (total, mesh) =>
      total + mesh.attributes.position.array.length / 3,
    0
  );

  const triangleCount = meshes.reduce(
    (total, mesh) => total + mesh.index.array.length / 3,
    0
  );

  const faceCount = meshes.reduce(
    (total, mesh) => total + (mesh.brep_faces?.length ?? 0),
    0
  );

  const bounds = calculateBounds(meshes);

  if (!bounds) {
    throw new Error("Could not calculate STEP model bounds.");
  }

  const renderedViews: RenderedView[] = [];

  for (const view of VIEW_DEFINITIONS) {
    const imagePath = path.join(
      outputDirectory,
      `step-${view.name}.png`
    );

    await renderView(
      meshes,
      bounds,
      [...view.direction],
      [...view.up],
      imagePath
    );

    renderedViews.push({
      name: view.name,
      imagePath,
      mimeType: "image/png",
    });
  }

  return {
    format: "step",
    unit: "millimeter",
    nodeCount: countNodes(result.root),
    meshCount: meshes.length,
    solidCount: meshes.length,
    vertexCount,
    triangleCount,
    faceCount,
    bounds,
    assembly: buildAssemblyTree(result.root),
    meshes: meshes.map((mesh) => ({
      name: mesh.name || "Unnamed",
      vertexCount: mesh.attributes.position.array.length / 3,
      triangleCount: mesh.index.array.length / 3,
      faceCount: mesh.brep_faces?.length ?? 0,
      color: mesh.color ?? null,
    })),
    renderedViews,
  };
}
