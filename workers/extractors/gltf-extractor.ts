import { NodeIO } from "@gltf-transform/core";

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
}

export async function extractGLTF(
  filePath: string,
): Promise<GLTFExtractionResult> {
  const io = new NodeIO();

  const document = await io.read(filePath);
  const root = document.getRoot();

  const nodes = root.listNodes();
  const meshes = root.listMeshes();
  const materials = root.listMaterials();

  const meshResults: GLTFExtractionResult["meshes"] = [];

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

  return {
    nodeCount: nodes.length,
    meshCount: meshes.length,
    materialCount: materials.length,
    nodes: nodes.map((node) => node.getName() || "Unnamed node"),
    meshes: meshResults,
    materials: materials.map(
      (material) => material.getName() || "Unnamed material",
    ),
  };
}
