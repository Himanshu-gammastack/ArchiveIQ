
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {
  Box3,
  Vector3,
} from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

export interface STLExtractionResult {
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  meshes: {
    name: string;
    vertices: number;
    triangles: number;
    materials: string[];
  }[];
  bounds: {
    min: number[];
    max: number[];
  } | null;
  renderedViews: {
    name: string;
    imagePath: string;
    mimeType: "image/png";
  }[];
}

interface Triangle {
  a: Vector3;
  b: Vector3;
  c: Vector3;
  normal: Vector3;
}

interface ViewDefinition {
  name: string;
  direction: Vector3;
  up: Vector3;
}

const IMAGE_SIZE = 1400;
const IMAGE_PADDING = 80;

const VIEWS: ViewDefinition[] = [
  {
    name: "front",
    direction: new Vector3(0, 0, 1),
    up: new Vector3(0, 1, 0),
  },
  {
    name: "back",
    direction: new Vector3(0, 0, -1),
    up: new Vector3(0, 1, 0),
  },
  {
    name: "left",
    direction: new Vector3(-1, 0, 0),
    up: new Vector3(0, 1, 0),
  },
  {
    name: "right",
    direction: new Vector3(1, 0, 0),
    up: new Vector3(0, 1, 0),
  },
  {
    name: "top",
    direction: new Vector3(0, 1, 0),
    up: new Vector3(0, 0, -1),
  },
  {
    name: "isometric",
    direction: new Vector3(1, 1, 1).normalize(),
    up: new Vector3(0, 1, 0),
  },
];

function getTriangles(
  positions: Float32Array,
  indices?: ArrayLike<number>,
): Triangle[] {
  const triangles: Triangle[] = [];

  const vertexCount = indices ? indices.length : positions.length / 3;

  for (let i = 0; i + 2 < vertexCount; i += 3) {
    const getVertex = (vertexIndex: number) => {
      const actualIndex = indices ? indices[vertexIndex] : vertexIndex;
      const offset = actualIndex * 3;

      return new Vector3(
        positions[offset],
        positions[offset + 1],
        positions[offset + 2],
      );
    };

    const a = getVertex(i);
    const b = getVertex(i + 1);
    const c = getVertex(i + 2);

    const normal = new Vector3()
      .subVectors(b, a)
      .cross(new Vector3().subVectors(c, a));

    if (normal.lengthSq() < 1e-12) {
      continue;
    }

    normal.normalize();

    triangles.push({
      a,
      b,
      c,
      normal,
    });
  }

  return triangles;
}

function projectPoint(
  point: Vector3,
  center: Vector3,
  right: Vector3,
  up: Vector3,
  direction: Vector3,
) {
  const relative = point.clone().sub(center);

  return {
    x: relative.dot(right),
    y: -relative.dot(up),
    depth: relative.dot(direction),
  };
}

function renderView(
  triangles: Triangle[],
  bounds: Box3,
  view: ViewDefinition,
): string {
  const center = bounds.getCenter(new Vector3());

  const direction = view.direction.clone().normalize();
  const up = view.up.clone().normalize();

  const right = new Vector3()
    .crossVectors(up, direction)
    .normalize();

  const correctedUp = new Vector3()
    .crossVectors(direction, right)
    .normalize();

  const projected = triangles.map((triangle) => {
    const a = projectPoint(
      triangle.a,
      center,
      right,
      correctedUp,
      direction,
    );

    const b = projectPoint(
      triangle.b,
      center,
      right,
      correctedUp,
      direction,
    );

    const c = projectPoint(
      triangle.c,
      center,
      right,
      correctedUp,
      direction,
    );

    const averageDepth = (a.depth + b.depth + c.depth) / 3;

    return {
      points: [a, b, c],
      depth: averageDepth,
      normal: triangle.normal,
    };
  });

  const allPoints = projected.flatMap((item) => item.points);

  const minX = Math.min(...allPoints.map((point) => point.x));
  const maxX = Math.max(...allPoints.map((point) => point.x));
  const minY = Math.min(...allPoints.map((point) => point.y));
  const maxY = Math.max(...allPoints.map((point) => point.y));

  const modelWidth = Math.max(maxX - minX, 1e-6);
  const modelHeight = Math.max(maxY - minY, 1e-6);

  const availableSize = IMAGE_SIZE - IMAGE_PADDING * 2;

  const scale = Math.min(
    availableSize / modelWidth,
    availableSize / modelHeight,
  );

  const offsetX =
    (IMAGE_SIZE - modelWidth * scale) / 2 - minX * scale;

  const offsetY =
    (IMAGE_SIZE - modelHeight * scale) / 2 - minY * scale;

  // Draw distant triangles first.
  projected.sort((a, b) => a.depth - b.depth);

  const lightDirection = new Vector3(1, 2, 3).normalize();

  const polygons = projected.map((triangle) => {
    const points = triangle.points
      .map((point) => {
        const x = point.x * scale + offsetX;
        const y = point.y * scale + offsetY;

        return `${x.toFixed(2)},${y.toFixed(2)}`;
      })
      .join(" ");

    const light = Math.abs(
      triangle.normal.dot(lightDirection),
    );

    const brightness = Math.round(125 + light * 90);

    return `
      <polygon
        points="${points}"
        fill="rgb(${brightness},${brightness},${brightness})"
        stroke="#555555"
        stroke-width="1"
        stroke-linejoin="round"
      />
    `;
  });

  return `
    <svg
      width="${IMAGE_SIZE}"
      height="${IMAGE_SIZE}"
      viewBox="0 0 ${IMAGE_SIZE} ${IMAGE_SIZE}"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        width="${IMAGE_SIZE}"
        height="${IMAGE_SIZE}"
        fill="#ffffff"
      />
      ${polygons.join("\n")}
    </svg>
  `;
}

async function renderViews(
  triangles: Triangle[],
  bounds: Box3,
  outputDirectory: string,
) {
  const renderedViews: STLExtractionResult["renderedViews"] = [];

  for (const view of VIEWS) {
    const svg = renderView(triangles, bounds, view);

    const imagePath = path.join(
      outputDirectory,
      `${view.name}.png`,
    );

    await sharp(Buffer.from(svg))
      .png()
      .toFile(imagePath);

    renderedViews.push({
      name: view.name,
      imagePath,
      mimeType: "image/png",
    });
  }

  return renderedViews;
}

export async function extractSTL(
  filePath: string,
  outputDirectory: string,
): Promise<STLExtractionResult> {
  await mkdir(outputDirectory, { recursive: true });

  const fileBuffer = await readFile(filePath);

  // Convert Node Buffer into an exact ArrayBuffer for STLLoader.
  const arrayBuffer = fileBuffer.buffer.slice(
    fileBuffer.byteOffset,
    fileBuffer.byteOffset + fileBuffer.byteLength,
  ) as ArrayBuffer;

  const loader = new STLLoader();
  const geometry = loader.parse(arrayBuffer);

  const positionAttribute = geometry.getAttribute("position");

  if (!positionAttribute || positionAttribute.count < 3) {
    throw new Error("STL file contains no valid triangle geometry.");
  }

  geometry.computeBoundingBox();

  const boundingBox = geometry.boundingBox;

  if (!boundingBox || boundingBox.isEmpty()) {
    throw new Error("Unable to calculate STL model bounds.");
  }

  const positions = positionAttribute.array as Float32Array;
  const index = geometry.getIndex();

  const triangles = getTriangles(
    positions,
    index?.array,
  );

  if (triangles.length === 0) {
    throw new Error("STL file contains no renderable triangles.");
  }

  const bounds = {
    min: boundingBox.min.toArray(),
    max: boundingBox.max.toArray(),
  };

  const renderedViews = await renderViews(
    triangles,
    boundingBox,
    outputDirectory,
  );

  geometry.dispose();

  return {
    meshCount: 1,
    vertexCount: positionAttribute.count,
    triangleCount: triangles.length,
    meshes: [
      {
        name: path.basename(filePath, path.extname(filePath)),
        vertices: positionAttribute.count,
        triangles: triangles.length,
        materials: [],
      },
    ],
    bounds,
    renderedViews,
  };
}
