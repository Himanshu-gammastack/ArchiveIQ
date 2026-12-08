
import { readFile } from "node:fs/promises";
import { Box3, Mesh, Vector3 } from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";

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
}

export async function extractOBJ(
  filePath: string,
): Promise<OBJExtractionResult> {
  const content = await readFile(filePath, "utf-8");

  const loader = new OBJLoader();
  const object = loader.parse(content);

  object.updateMatrixWorld(true);

  const meshes: OBJExtractionResult["meshes"] = [];

  let vertexCount = 0;
  let triangleCount = 0;

  object.traverse((child) => {
    const mesh = child as Mesh;

    if (!mesh.isMesh || !mesh.geometry) {
      return;
    }

    const position = mesh.geometry.getAttribute("position");

    if (!position) {
      return;
    }

    const vertices = position.count;
    const triangles =
      (mesh.geometry.index?.count ?? position.count) / 3;

    const materialList = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];

    const materials = materialList.map(
      (material) => material.name || "Unnamed material",
    );

    vertexCount += vertices;
    triangleCount += triangles;

    meshes.push({
      name: mesh.name || "Unnamed mesh",
      vertices,
      triangles,
      materials,
    });
  });

  const box = new Box3().setFromObject(object);

  return {
    meshCount: meshes.length,
    vertexCount,
    triangleCount,
    meshes,
    bounds: box.isEmpty()
      ? null
      : {
          min: box.min.toArray(),
          max: box.max.toArray(),
        },
  };
}
