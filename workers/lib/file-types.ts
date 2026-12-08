
export type FileCategory =
  | "pdf"
  | "image"
  | "cad"
  | "3d"
  | "unsupported";

const EXTENSION_CATEGORIES: Record<string, FileCategory> = {
  // Documents
  pdf: "pdf",

  // Images
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",

  // CAD
  dwg: "cad",
  dxf: "cad",
  dgn: "cad",

  // 3D models
  glb: "3d",
  gltf: "3d",
  obj: "3d",
  stl: "3d",
  ifc: "3d",
  step: "3d",
  stp: "3d",
  fbx: "3d",
};

export function getFileCategory(
  filename: string,
): FileCategory {
  const extension = filename
    .split(".")
    .pop()
    ?.toLowerCase();

  if (!extension) {
    return "unsupported";
  }

  return EXTENSION_CATEGORIES[extension] ?? "unsupported";
}

export function classifyFiles(files: { name: string }[]) {
  return files.map((file) => ({
    ...file,
    category: getFileCategory(file.name),
  }));
}
