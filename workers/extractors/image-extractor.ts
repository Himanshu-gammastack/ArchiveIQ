
import sharp from "sharp";
import path from "node:path";

export interface ImageExtractionResult {
  originalPath: string;
  normalizedPath: string;
  width: number;
  height: number;
  format: string;
}

export async function extractImage(
  filePath: string,
  outputDirectory: string,
): Promise<ImageExtractionResult> {
  const metadata = await sharp(filePath).metadata();

  if (!metadata.width || !metadata.height) {
    throw new Error(`Unable to read image dimensions: ${filePath}`);
  }

  const filename = path.parse(filePath).name;

  const normalizedPath = path.join(
    outputDirectory,
    `${filename}-normalized.jpg`,
  );

  await sharp(filePath)
    .rotate()
    .toColourspace("srgb")
    .resize({
      width: 3072,
      height: 3072,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({
      quality: 90,
      mozjpeg: true,
    })
    .toFile(normalizedPath);

  return {
    originalPath: filePath,
    normalizedPath,
    width: metadata.width,
    height: metadata.height,
    format: metadata.format || "unknown",
  };
}
