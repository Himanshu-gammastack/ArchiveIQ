import path from "node:path";
import { mkdir } from "node:fs/promises";
import { NodeIO, Primitive } from "@gltf-transform/core";
import sharp from "sharp";

type Vec3 = [number, number, number];

interface RenderTriangle {
  points: [Vec3, Vec3, Vec3];
}

interface RenderLine {
  start: Vec3;
  end: Vec3;
}

interface RenderGeometry {
  triangles: RenderTriangle[];
  lines: RenderLine[];
  points: Vec3[];
  vertices: Vec3[];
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

export interface GLTFExtractionResult {
  nodeCount: number;
  meshCount: number;
  materialCount: number;
  nodes: string[];
  meshes: {
    name: string;
    primitiveCount: number;
    vertexCount: number;
    materials: string[];
    bounds: {
      min: number[] | null;
      max: number[] | null;
    };
  }[];
  materials: string[];
  renderedViews: {
    name: string;
    imagePath: string;
    mimeType: "image/png";
  }[];
  modelBounds: {
    min: Vec3 | null;
    max: Vec3 | null;
  };
}

const IMAGE_SIZE = 1800;
const PADDING = 120;
const MAX_TRIANGLES_PER_VIEW = 25000;
const MAX_LINES_PER_VIEW = 40000;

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

  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function transformPoint(point: Vec3, matrix: ArrayLike<number>): Vec3 {
  const [x, y, z] = point;

  return [
    matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  ];
}

function updateBounds(
  point: Vec3,
  min: Vec3 | null,
  max: Vec3 | null,
): { min: Vec3; max: Vec3 } {
  if (!min || !max) {
    return {
      min: [...point],
      max: [...point],
    };
  }

  return {
    min: [
      Math.min(min[0], point[0]),
      Math.min(min[1], point[1]),
      Math.min(min[2], point[2]),
    ],
    max: [
      Math.max(max[0], point[0]),
      Math.max(max[1], point[1]),
      Math.max(max[2], point[2]),
    ],
  };
}

function collectPrimitiveGeometry(
  primitive: Primitive,
  worldMatrix: ArrayLike<number>,
  geometry: RenderGeometry,
): void {
  const position = primitive.getAttribute("POSITION");

  if (!position) {
    return;
  }

  const positions: Vec3[] = [];

  for (let i = 0; i < position.getCount(); i++) {
    const value = position.getElement(i, [0, 0, 0]);

    const transformed = transformPoint(
      [value[0], value[1], value[2]],
      worldMatrix,
    );

    positions.push(transformed);
    geometry.vertices.push(transformed);
  }

  const indicesAccessor = primitive.getIndices();
  const indicesArray = indicesAccessor?.getArray();

  const indices = indicesArray
    ? Array.from(indicesArray, Number)
    : positions.map((_, index) => index);

  const mode = primitive.getMode();

  if (mode === 4) {
    // TRIANGLES
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = positions[indices[i]];
      const b = positions[indices[i + 1]];
      const c = positions[indices[i + 2]];

      if (a && b && c) {
        geometry.triangles.push({
          points: [a, b, c],
        });
      }
    }
  } else if (mode === 5) {
    // TRIANGLE_STRIP
    for (let i = 0; i + 2 < indices.length; i++) {
      const a = positions[indices[i]];
      const b = positions[indices[i + 1]];
      const c = positions[indices[i + 2]];

      if (a && b && c) {
        geometry.triangles.push({
          points: i % 2 === 0 ? [a, b, c] : [b, a, c],
        });
      }
    }
  } else if (mode === 6) {
    // TRIANGLE_FAN
    const first = positions[indices[0]];

    for (let i = 1; i + 1 < indices.length; i++) {
      const b = positions[indices[i]];
      const c = positions[indices[i + 1]];

      if (first && b && c) {
        geometry.triangles.push({
          points: [first, b, c],
        });
      }
    }
  } else if (mode === 1) {
    // LINES
    for (let i = 0; i + 1 < indices.length; i += 2) {
      const start = positions[indices[i]];
      const end = positions[indices[i + 1]];

      if (start && end) {
        geometry.lines.push({ start, end });
      }
    }
  } else if (mode === 2 || mode === 3) {
    // LINE_LOOP / LINE_STRIP
    for (let i = 0; i + 1 < indices.length; i++) {
      const start = positions[indices[i]];
      const end = positions[indices[i + 1]];

      if (start && end) {
        geometry.lines.push({ start, end });
      }
    }

    if (mode === 2 && indices.length > 2) {
      const start = positions[indices[indices.length - 1]];
      const end = positions[indices[0]];

      if (start && end) {
        geometry.lines.push({ start, end });
      }
    }
  } else if (mode === 0) {
    // POINTS
    for (const index of indices) {
      const point = positions[index];

      if (point) {
        geometry.points.push(point);
      }
    }
  }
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

function shadeTriangle(
  points: [ProjectedPoint, ProjectedPoint, ProjectedPoint],
): string {
  const a = points[0];
  const b = points[1];
  const c = points[2];

  const normal = normalize(
    cross(
      [b.x - a.x, b.y - a.y, b.depth - a.depth],
      [c.x - a.x, c.y - a.y, c.depth - a.depth],
    ),
  );

  const light = normalize([-0.4, 0.8, 0.6]);

  const brightness = Math.max(
    0.35,
    Math.min(1, 0.55 + Math.abs(dot(normal, light)) * 0.45),
  );

  const channel = Math.round(155 + brightness * 75);

  return `rgb(${channel}, ${channel}, ${channel})`;
}

async function renderView(
  geometry: RenderGeometry,
  view: CameraView,
  outputDirectory: string,
): Promise<string> {
  const direction = normalize(view.direction);
  
  const worldUp: Vec3 =
    Math.abs(dot(direction, [0, 1, 0])) > 0.99 ? [0, 0, 1] : [0, 1, 0];

  const right = normalize(cross(worldUp, direction));
  const up = normalize(cross(direction, right));

  const projectedTriangles = geometry.triangles.map((triangle) => {
    const points = triangle.points.map((point) =>
      projectPoint(point, right, up, direction),
    ) as [ProjectedPoint, ProjectedPoint, ProjectedPoint];

    return {
      points,
      depth: (points[0].depth + points[1].depth + points[2].depth) / 3,
    };
  });

  const projectedLines = geometry.lines.map((line) => ({
    start: projectPoint(line.start, right, up, direction),
    end: projectPoint(line.end, right, up, direction),
  }));

  const projectedPoints = geometry.points.map((point) =>
    projectPoint(point, right, up, direction),
  );

  const allPoints = [
    ...projectedTriangles.flatMap((item) => item.points),
    ...projectedLines.flatMap((item) => [item.start, item.end]),
    ...projectedPoints,
  ];

  if (allPoints.length === 0) {
    throw new Error(`No renderable geometry found for ${view.name} view.`);
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const point of allPoints) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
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

  const triangleStride = Math.max(
    1,
    Math.ceil(projectedTriangles.length / MAX_TRIANGLES_PER_VIEW),
  );

  const selectedTriangles = projectedTriangles
    .filter((_, index) => index % triangleStride === 0)
    .sort((a, b) => a.depth - b.depth);

  const lineStride = Math.max(
    1,
    Math.ceil(projectedLines.length / MAX_LINES_PER_VIEW),
  );

  const selectedLines = projectedLines.filter(
    (_, index) => index % lineStride === 0,
  );

  const triangleSvg = selectedTriangles
    .map((triangle) => {
      const points = triangle.points.map(toScreen);

      const fill = shadeTriangle(triangle.points);

      return `
        <polygon
          points="${points.map((point) => `${point.x},${point.y}`).join(" ")}"
          fill="${fill}"
          stroke="#64748b"
          stroke-width="0.5"
          stroke-linejoin="round"
        />
      `;
    })
    .join("");

  const lineSvg = selectedLines
    .map((line) => {
      const start = toScreen(line.start);
      const end = toScreen(line.end);

      return `
        <line
          x1="${start.x}"
          y1="${start.y}"
          x2="${end.x}"
          y2="${end.y}"
          stroke="#334155"
          stroke-width="1.2"
        />
      `;
    })
    .join("");

  const pointSvg = projectedPoints
    .slice(0, MAX_LINES_PER_VIEW)
    .map((point) => {
      const screen = toScreen(point);

      return `<circle cx="${screen.x}" cy="${screen.y}" r="2" fill="#334155"/>`;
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
      ${lineSvg}
      ${pointSvg}

      <text
        x="40"
        y="65"
        font-size="30"
        font-family="Arial, sans-serif"
        fill="#334155"
      >${view.name.toUpperCase()} VIEW</text>
    </svg>
  `;

  const outputPath = path.join(outputDirectory, `gltf-${view.name}.png`);

  await sharp(Buffer.from(svg)).png().toFile(outputPath);

  return outputPath;
}

async function renderModelViews(
  geometry: RenderGeometry,
  outputDirectory: string,
): Promise<GLTFExtractionResult["renderedViews"]> {
  const renderedViews: GLTFExtractionResult["renderedViews"] = [];

  for (const view of CAMERA_VIEWS) {
    const imagePath = await renderView(geometry, view, outputDirectory);

    renderedViews.push({
      name: view.name,
      imagePath,
      mimeType: "image/png",
    });
  }

  return renderedViews;
}

export async function extractGLTF(
  filePath: string,
  outputDirectory: string,
): Promise<GLTFExtractionResult> {
  await mkdir(outputDirectory, { recursive: true });

  const io = new NodeIO();

  const document = await io.read(filePath);
  const root = document.getRoot();

  const nodes = root.listNodes();
  const meshes = root.listMeshes();
  const materials = root.listMaterials();

  const meshResults: GLTFExtractionResult["meshes"] = [];

  const geometry: RenderGeometry = {
    triangles: [],
    lines: [],
    points: [],
    vertices: [],
  };

  let modelMin: Vec3 | null = null;
  let modelMax: Vec3 | null = null;

  for (const mesh of meshes) {
    const primitives = mesh.listPrimitives();

    let vertexCount = 0;

    const materialNames = new Set<string>();

    let minBounds: number[] | null = null;
    let maxBounds: number[] | null = null;

    for (const primitive of primitives) {
      const position = primitive.getAttribute("POSITION");

      if (position) {
        vertexCount += position.getCount();

        const min = position.getMin([0, 0, 0]);
        const max = position.getMax([0, 0, 0]);

        if (min && max) {
          if (!minBounds) {
            minBounds = [...min];
            maxBounds = [...max];
          } else {
            minBounds = minBounds.map((value, index) =>
              Math.min(value, min[index]),
            );

            maxBounds = maxBounds!.map((value, index) =>
              Math.max(value, max[index]),
            );
          }
        }
      }

      const material = primitive.getMaterial();

      if (material) {
        materialNames.add(material.getName() || "Unnamed material");
      }
    }

    meshResults.push({
      name: mesh.getName() || "Unnamed mesh",
      primitiveCount: primitives.length,
      vertexCount,
      materials: [...materialNames],
      bounds: {
        min: minBounds,
        max: maxBounds,
      },
    });
  }

  // Use node world matrices so parent transforms are included.
  for (const node of nodes) {
    const mesh = node.getMesh();

    if (!mesh) {
      continue;
    }

    const worldMatrix = node.getWorldMatrix();

    for (const primitive of mesh.listPrimitives()) {
      collectPrimitiveGeometry(primitive, worldMatrix, geometry);
    }
  }

  for (const vertex of geometry.vertices) {
    const bounds = updateBounds(vertex, modelMin, modelMax);

    modelMin = bounds.min;
    modelMax = bounds.max;
  }

  if (geometry.vertices.length === 0) {
    throw new Error("The GLTF file contains no renderable POSITION geometry.");
  }

  const renderedViews = await renderModelViews(geometry, outputDirectory);

  return {
    nodeCount: nodes.length,
    meshCount: meshes.length,
    materialCount: materials.length,
    nodes: nodes.map((node) => node.getName() || "Unnamed node"),
    meshes: meshResults,
    materials: materials.map(
      (material) => material.getName() || "Unnamed material",
    ),
    renderedViews,
    modelBounds: {
      min: modelMin,
      max: modelMax,
    },
  };
}
