
import { readFile } from "node:fs/promises";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

export interface STLExtractionResult {
  vertexCount: number;
  triangleCount: number;
  hasNormals: boolean;
  hasColors: boolean;
  bounds: {
    min: number[];
    max: number[];
  } | null;
}

export async function extractSTL(
  filePath: string,
): Promise<STLExtractionResult> {
  const buffer = await readFile(filePath);

  // Create an exact ArrayBuffer for STLLoader.
  const arrayBuffer = new ArrayBuffer(buffer.byteLength);
  new Uint8Array(arrayBuffer).set(buffer);

  const loader = new STLLoader();
  const geometry = loader.parse(arrayBuffer);

  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const color = geometry.getAttribute("color");

  geometry.computeBoundingBox();

  const bounds = geometry.boundingBox;

  return {
    vertexCount: position?.count ?? 0,
    triangleCount: (position?.count ?? 0) / 3,
    hasNormals: Boolean(normal),
    hasColors: Boolean(color),
    bounds: bounds
      ? {
          min: bounds.min.toArray(),
          max: bounds.max.toArray(),
        }
      : null,
  };
}
