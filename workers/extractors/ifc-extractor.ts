import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { Box3, Matrix4, Vector3 } from "three";
import { IfcAPI } from "web-ifc";

export interface IFCExtractionResult {
  schema: string;
  elementCount: number;
  elementTypeCounts: Record<string, number>;
  storeys: {
    name: string;
    description: string;
    expressID: number;
  }[];
  elements: {
    expressID: number;
    type: string;
    globalId: string;
    name: string;
    description: string;
    objectType: string;

    propertySets: {
      name: string;
      properties: {
        name: string;
        value: string;
      }[];
    }[];

    quantitySets: {
      name: string;
      quantities: {
        name: string;
        value: string;
      }[];
    }[];
  }[];
  vertexCount: number;
  triangleCount: number;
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
const MAX_RENDER_TRIANGLES = 150_000;
const MAX_ELEMENT_DETAILS = 500;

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

function getValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  if (typeof value === "object" && "value" in value) {
    return getValue((value as { value: unknown }).value);
  }

  return String(value);
}

function getElementDetails(
  api: IfcAPI,
  modelID: number,
  expressID: number,
  type: string,
) {
  const line = api.GetLine(modelID, expressID);

  return {
    expressID,
    type,
    globalId: getValue(line.GlobalId),
    name: getValue(line.Name),
    description: getValue(line.Description),
    objectType: getValue(line.ObjectType),
  };
}


function getReferenceID(value: unknown): number | null {
  if (
    value &&
    typeof value === "object" &&
    "value" in value &&
    typeof (value as { value: unknown }).value === "number"
  ) {
    return (value as { value: number }).value;
  }

  return null;
}

function resolveIfcReference(
  api: IfcAPI,
  modelID: number,
  value: unknown,
): any {
  const referenceID = getReferenceID(value);

  if (referenceID !== null) {
    return api.GetLine(modelID, referenceID, true);
  }

  return value;
}

function getPropertyValue(property: any): string {
  const valueKeys = [
    "NominalValue",
    "LengthValue",
    "AreaValue",
    "VolumeValue",
    "CountValue",
    "WeightValue",
    "TimeValue",
    "NumberValue",
    "MassValue",
    "RealValue",
    "IntegerValue",
    "BooleanValue",
    "LogicalValue",
    "Label",
    "Text",
  ];

  for (const key of valueKeys) {
    if (property?.[key] !== undefined && property[key] !== null) {
      return getValue(property[key]);
    }
  }

  return "";
}

async function extractIfcPropertyData(
  api: IfcAPI,
  modelID: number,
  expressID: number,
) {
  const propertySets: {
    name: string;
    properties: { name: string; value: string }[];
  }[] = [];

  const quantitySets: {
    name: string;
    quantities: { name: string; value: string }[];
  }[] = [];

  // Instance-level property and quantity sets.
  const instanceDefinitions =
    await api.properties.getPropertySets(
      modelID,
      expressID,
      true,
    );

  // Type-level property sets.
  const typeDefinitions =
    await api.properties.getTypeProperties(
      modelID,
      expressID,
      true,
    );

  const processDefinition = (
    definition: any,
    source: "instance" | "type",
  ) => {
    if (!definition) return;

    const name = getValue(definition.Name) || "Unnamed set";

    // IfcElementQuantity contains Quantities.
    if (Array.isArray(definition.Quantities)) {
      const quantities = definition.Quantities.map(
        (rawQuantity: any) => {
          const quantity = resolveIfcReference(
            api,
            modelID,
            rawQuantity,
          );

          const valueKeys = [
            "LengthValue",
            "AreaValue",
            "VolumeValue",
            "CountValue",
            "WeightValue",
            "TimeValue",
          ];

          let value = "";

          for (const key of valueKeys) {
            if (
              quantity?.[key] !== undefined &&
              quantity[key] !== null
            ) {
              value = getValue(quantity[key]);
              break;
            }
          }

          return {
            name: getValue(quantity?.Name) || "Unnamed quantity",
            value,
          };
        },
      );

      quantitySets.push({
        name: `${name}${source === "type" ? " (type)" : ""}`,
        quantities: quantities.filter(
          (item: { name: string; value: string }) => item.value !== "",
        ),
      });

      return;
    }

    // IfcPropertySet contains HasProperties.
    if (Array.isArray(definition.HasProperties)) {
      const properties = definition.HasProperties.map(
        (rawProperty: any) => {
          const property = resolveIfcReference(
            api,
            modelID,
            rawProperty,
          );

          return {
            name: getValue(property?.Name) || "Unnamed property",
            value: getPropertyValue(property),
          };
        },
      );

      propertySets.push({
        name: `${name}${source === "type" ? " (type)" : ""}`,
        properties: properties.filter(
          (item: { name: string; value: string }) => item.value !== "",
        ),
      });
    }
  };

  for (const definition of instanceDefinitions ?? []) {
    processDefinition(definition, "instance");
  }

  // Type definitions contain HasPropertySets references.
  for (const typeDefinition of typeDefinitions ?? []) {
    const typePropertySets = typeDefinition.HasPropertySets ?? [];

    for (const rawSet of typePropertySets) {
      const propertySet = resolveIfcReference(
        api,
        modelID,
        rawSet,
      );

      processDefinition(propertySet, "type");
    }
  }

  return {
    propertySets: propertySets.filter(
      (set) => set.properties.length > 0,
    ),
    quantitySets: quantitySets.filter(
      (set) => set.quantities.length > 0,
    ),
  };
}

function renderView(
  triangles: Triangle[],
  bounds: Box3,
  view: ViewDefinition,
): string {
  const center = bounds.getCenter(new Vector3());

  const direction = view.direction.clone().normalize();
  const right = new Vector3().crossVectors(view.up, direction).normalize();

  const correctedUp = new Vector3().crossVectors(direction, right).normalize();

  const projectPoint = (point: Vector3) => {
    const relative = point.clone().sub(center);

    return {
      x: relative.dot(right),
      y: -relative.dot(correctedUp),
      depth: relative.dot(direction),
    };
  };

  const projected = triangles.map((triangle) => {
    const a = projectPoint(triangle.a);
    const b = projectPoint(triangle.b);
    const c = projectPoint(triangle.c);

    return {
      points: [a, b, c],
      depth: (a.depth + b.depth + c.depth) / 3,
      normal: triangle.normal,
    };
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const item of projected) {
    for (const point of item.points) {
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
  }

  const modelWidth = Math.max(maxX - minX, 1e-6);
  const modelHeight = Math.max(maxY - minY, 1e-6);

  const availableSize = IMAGE_SIZE - IMAGE_PADDING * 2;

  const scale = Math.min(
    availableSize / modelWidth,
    availableSize / modelHeight,
  );

  const offsetX = (IMAGE_SIZE - modelWidth * scale) / 2 - minX * scale;

  const offsetY = (IMAGE_SIZE - modelHeight * scale) / 2 - minY * scale;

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

    const brightness = Math.round(
      125 + Math.abs(triangle.normal.dot(lightDirection)) * 90,
    );

    return `
      <polygon
        points="${points}"
        fill="rgb(${brightness},${brightness},${brightness})"
        stroke="#555555"
        stroke-width="0.7"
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
  const renderedViews: IFCExtractionResult["renderedViews"] = [];

  for (const view of VIEWS) {
    const svg = renderView(triangles, bounds, view);

    const imagePath = path.join(outputDirectory, `${view.name}.png`);

    await sharp(Buffer.from(svg)).png().toFile(imagePath);

    renderedViews.push({
      name: view.name,
      imagePath,
      mimeType: "image/png",
    });
  }

  return renderedViews;
}

export async function extractIFC(
  filePath: string,
  outputDirectory: string,
): Promise<IFCExtractionResult> {
  await mkdir(outputDirectory, { recursive: true });

  const fileBuffer = await readFile(filePath);

  const api = new IfcAPI();

  let modelID: number | null = null;

  try {
    await api.Init();

    modelID = api.OpenModel(new Uint8Array(fileBuffer));

    if (modelID === -1) {
      throw new Error("Unable to open IFC model.");
    }

    const schema = api.GetModelSchema(modelID);

    // Extract counts for all IFC element types.
    const elementTypeCounts: Record<string, number> = {};

    let elementCount = 0;

    const types = api.GetAllTypesOfModel(modelID);

    for (const typeInfo of types) {
      if (!api.IsIfcElement(typeInfo.typeID)) {
        continue;
      }

      const ids = api.GetLineIDsWithType(modelID, typeInfo.typeID, false);

      const count = ids.size();

      if (count > 0) {
        elementTypeCounts[typeInfo.typeName] = count;
        elementCount += count;
      }
    }

    // Extract storey information.
    const storeys: IFCExtractionResult["storeys"] = [];

    const storeyType = api.GetTypeCodeFromName("IFCBUILDINGSTOREY");

    if (storeyType !== 0) {
      const storeyIDs = api.GetLineIDsWithType(modelID, storeyType, false);

      for (let i = 0; i < storeyIDs.size(); i++) {
        const expressID = storeyIDs.get(i);
        const line = api.GetLine(modelID, expressID);

        storeys.push({
          name: getValue(line.Name),
          description: getValue(line.Description),
          expressID,
        });
      }
    }

    // Extract a limited sample of individual building elements.
    const elements: IFCExtractionResult["elements"] = [];

    for (const typeInfo of types) {
      if (
        !api.IsIfcElement(typeInfo.typeID) ||
        elements.length >= MAX_ELEMENT_DETAILS
      ) {
        continue;
      }

      const ids = api.GetLineIDsWithType(modelID, typeInfo.typeID, false);

      for (
        let i = 0;
        i < ids.size() && elements.length < MAX_ELEMENT_DETAILS;
        i++
      ) {
        const expressID = ids.get(i);

        const elementDetails = getElementDetails(
          api,
          modelID,
          expressID,
          typeInfo.typeName,
        );

        const propertyData = await extractIfcPropertyData(
          api,
          modelID,
          expressID,
        );

        elements.push({
          ...elementDetails,
          ...propertyData,
        });
      }
    }

    // Extract geometry and apply each IFC placement transformation.
    const triangles: Triangle[] = [];
    const bounds = new Box3();

    let vertexCount = 0;
    let triangleCount = 0;

    api.StreamAllMeshes(modelID, (mesh) => {
      for (
        let geometryIndex = 0;
        geometryIndex < mesh.geometries.size();
        geometryIndex++
      ) {
        const placedGeometry = mesh.geometries.get(geometryIndex);

        const geometry = api.GetGeometry(
          modelID!,
          placedGeometry.geometryExpressID,
        );

        const vertexData = api.GetVertexArray(
          geometry.GetVertexData(),
          geometry.GetVertexDataSize(),
        );

        const indexData = api.GetIndexArray(
          geometry.GetIndexData(),
          geometry.GetIndexDataSize(),
        );

        const transform = new Matrix4().fromArray(
          placedGeometry.flatTransformation,
        );

        const vertices: Vector3[] = [];

        // IFC vertex data contains position and normal values:
        // x, y, z, nx, ny, nz.
        for (let i = 0; i + 5 < vertexData.length; i += 6) {
          const vertex = new Vector3(
            vertexData[i],
            vertexData[i + 1],
            vertexData[i + 2],
          );

          vertex.applyMatrix4(transform);

          vertices.push(vertex);
          bounds.expandByPoint(vertex);
        }

        vertexCount += vertices.length;

        const currentTriangleCount = Math.floor(indexData.length / 3);

        triangleCount += currentTriangleCount;

        // Keep rendering memory bounded for large BIM models.
        const remainingBudget = MAX_RENDER_TRIANGLES - triangles.length;

        if (remainingBudget <= 0) {
          continue;
        }

        const samplingStep = Math.max(
          1,
          Math.ceil(currentTriangleCount / remainingBudget),
        );

        for (let i = 0; i + 2 < indexData.length; i += 3 * samplingStep) {
          const a = vertices[indexData[i]];
          const b = vertices[indexData[i + 1]];
          const c = vertices[indexData[i + 2]];

          if (!a || !b || !c) {
            continue;
          }

          const normal = new Vector3()
            .subVectors(b, a)
            .cross(new Vector3().subVectors(c, a));

          if (normal.lengthSq() < 1e-12) {
            continue;
          }

          normal.normalize();

          triangles.push({
            a: a.clone(),
            b: b.clone(),
            c: c.clone(),
            normal,
          });

          if (triangles.length >= MAX_RENDER_TRIANGLES) {
            break;
          }
        }
      }
    });

    if (bounds.isEmpty() || triangles.length === 0) {
      throw new Error("IFC model contains no renderable geometry.");
    }

    const renderedViews = await renderViews(triangles, bounds, outputDirectory);

    return {
      schema,
      elementCount,
      elementTypeCounts,
      storeys,
      elements,
      vertexCount,
      triangleCount,
      bounds: {
        min: bounds.min.toArray(),
        max: bounds.max.toArray(),
      },
      renderedViews,
    };
  } finally {
    if (modelID !== null && modelID !== -1) {
      api.CloseModel(modelID);
    }
  }
}
