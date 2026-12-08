
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import {
  Box3,
  Mesh,
  Vector3,
} from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import sharp from "sharp";

type Vec3 = [number, number, number];

interface Triangle {
  points: [Vec3, Vec3, Vec3];
}

interface CameraView {
  name: string;
  direction: Vec3;
}

interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
}

export interface OBJExtractionResult {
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

const IMAGE_SIZE = 1800;
const PADDING = 120;
const MAX_TRIANGLES_PER_VIEW = 25000;

const CAMERA_VIEWS: CameraView[] = [
  { name: "front", direction: [0, 0, 1] },
  { name: "back", direction: [0, 0, -1] },
  { name: "left", direction: [-1, 0, 0] },
  { name: "right", direction: [1, 0, 0] },
  { name: "top", direction: [0, 1, 0] },
  { name: "isometric", direction: [1, 1, 1] },
];

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(...vector);

  if (length === 0) {
    return [0, 0, 0];
  }

  return [
    vector[0] / length,
    vector[1] / length,
    vector[2] / length,
  ];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function projectPoint(
  point: Vec3,
  right: Vec3,
  up: Vec3,
  direction: Vec3,
): ProjectedPoint {
  return {
    x: dot(point, right),
    y: dot(point, up),
    depth: dot(point, direction),
  };
}

function collectTriangles(
  object: ReturnType<OBJLoader["parse"]>,
): Triangle[] {
  const triangles: Triangle[] = [];

  object.traverse((child) => {
    if (!(child instanceof Mesh) || !child.geometry) {
      return;
    }

    const geometry = child.geometry;
    const position = geometry.getAttribute("position");

    if (!position) {
      return;
    }

    const index = geometry.index;
    const elementCount = index ? index.count : position.count;

    const drawStart = geometry.drawRange.start;
    const drawEnd = Math.min(
      elementCount,
      Number.isFinite(geometry.drawRange.count)
        ? drawStart + geometry.drawRange.count
        : elementCount,
    );

    for (let i = drawStart; i + 2 < drawEnd; i += 3) {
      const ia = index ? index.getX(i) : i;
      const ib = index ? index.getX(i + 1) : i + 1;
      const ic = index ? index.getX(i + 2) : i + 2;

      const a = new Vector3().fromBufferAttribute(position, ia);
      const b = new Vector3().fromBufferAttribute(position, ib);
      const c = new Vector3().fromBufferAttribute(position, ic);

      a.applyMatrix4(child.matrixWorld);
      b.applyMatrix4(child.matrixWorld);
      c.applyMatrix4(child.matrixWorld);

      triangles.push({
        points: [
          [a.x, a.y, a.z],
          [b.x, b.y, b.z],
          [c.x, c.y, c.z],
        ],
      });
    }
  });

  return triangles;
}

async function renderView(
  triangles: Triangle[],
  view: CameraView,
  outputDirectory: string,
): Promise<string> {
  const direction = normalize(view.direction);

  // Avoid a zero-length camera basis for the top and bottom views.
  const worldUp: Vec3 =
    Math.abs(dot(direction, [0, 1, 0])) > 0.99
      ? [0, 0, 1]
      : [0, 1, 0];

  const right = normalize(cross(worldUp, direction));
  const up = normalize(cross(direction, right));

  const projected = triangles.map((triangle) => {
    const points = triangle.points.map((point) =>
      projectPoint(point, right, up, direction),
    ) as [ProjectedPoint, ProjectedPoint, ProjectedPoint];

    return {
      points,
      depth:
        (points[0].depth + points[1].depth + points[2].depth) / 3,
    };
  });

  if (projected.length === 0) {
    throw new Error(`No triangles available for ${view.name} view.`);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const triangle of projected) {
    for (const point of triangle.points) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
  }

  const modelWidth = Math.max(maxX - minX, 0.0001);
  const modelHeight = Math.max(maxY - minY, 0.0001);

  const availableSize = IMAGE_SIZE - PADDING * 2;

  const scale = Math.min(
    availableSize / modelWidth,
    availableSize / modelHeight,
  );

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  const toScreen = (point: ProjectedPoint) => ({
    x: IMAGE_SIZE / 2 + (point.x - centerX) * scale,
    y: IMAGE_SIZE / 2 - (point.y - centerY) * scale,
  });

  // Keep a bounded number of triangles for very large models.
  const stride = Math.max(
    1,
    Math.ceil(projected.length / MAX_TRIANGLES_PER_VIEW),
  );

  const selectedTriangles = projected
    .filter((_, index) => index % stride === 0)
    .sort((a, b) => a.depth - b.depth);

  const triangleSvg = selectedTriangles
    .map((triangle) => {
      const points = triangle.points.map(toScreen);

      return `
        <polygon
          points="${points.map((point) => `${point.x},${point.y}`).join(" ")}"
          fill="#cbd5e1"
          stroke="#475569"
          stroke-width="0.7"
          stroke-linejoin="round"
        />
      `;
    })
    .join("");

  const svg = `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="${IMAGE_SIZE}"
      height="${IMAGE_SIZE}"
      viewBox="0 0 ${IMAGE_SIZE} ${IMAGE_SIZE}"
    >
      <rect
        width="${IMAGE_SIZE}"
        height="${IMAGE_SIZE}"
        fill="#ffffff"
      />

      ${triangleSvg}

      <text
        x="40"
        y="65"
        font-size="30"
        font-family="Arial, sans-serif"
        fill="#334155"
      >${view.name.toUpperCase()} VIEW</text>
    </svg>
  `;

  const outputPath = path.join(
    outputDirectory,
    `obj-${view.name}.png`,
  );

  await sharp(Buffer.from(svg))
    .png()
    .toFile(outputPath);

  return outputPath;
}

export async function extractOBJ(
  filePath: string,
  outputDirectory: string,
): Promise<OBJExtractionResult> {
  await mkdir(outputDirectory, { recursive: true });

  const content = await readFile(filePath, "utf-8");

  if (!content.trim()) {
    throw new Error("OBJ file is empty.");
  }

  const loader = new OBJLoader();
  const object = loader.parse(content);

  object.updateMatrixWorld(true);

  const meshes: OBJExtractionResult["meshes"] = [];

  let vertexCount = 0;
  let triangleCount = 0;

  object.traverse((child) => {
    if (!(child instanceof Mesh) || !child.geometry) {
      return;
    }

    const position = child.geometry.getAttribute("position");

    if (!position) {
      return;
    }

    const vertices = position.count;
    const triangles =
      (child.geometry.index?.count ?? position.count) / 3;

    const materialList = Array.isArray(child.material)
      ? child.material
      : [child.material];

    const materials = materialList.map(
      (material) => material.name || "Unnamed material",
    );

    vertexCount += vertices;
    triangleCount += triangles;

    meshes.push({
      name: child.name || "Unnamed mesh",
      vertices,
      triangles,
      materials,
    });
  });

  const box = new Box3().setFromObject(object);

  const bounds = box.isEmpty()
    ? null
    : {
        min: box.min.toArray(),
        max: box.max.toArray(),
      };

  const triangles = collectTriangles(object);

  if (triangles.length === 0) {
    throw new Error(
      "The OBJ file contains no renderable triangle geometry.",
    );
  }

  const renderedViews: OBJExtractionResult["renderedViews"] = [];

  for (const view of CAMERA_VIEWS) {
    const imagePath = await renderView(
      triangles,
      view,
      outputDirectory,
    );

    renderedViews.push({
      name: view.name,
      imagePath,
      mimeType: "image/png",
    });
  }

  return {
    meshCount: meshes.length,
    vertexCount,
    triangleCount,
    meshes,
    bounds,
    renderedViews,
  };
}
