
import { extractProjectFile, type ExtractedProjectFile } from "../extractors";

interface DownloadedFile {
  name: string;
  localPath: string;
}

export async function extractProjectFiles(
  files: DownloadedFile[],
  outputDirectory: string,
): Promise<ExtractedProjectFile[]> {
  const results: ExtractedProjectFile[] = [];

  for (const file of files) {
    console.log(`\nExtracting: ${file.name}`);

    const result = await extractProjectFile(
      file.localPath,
      outputDirectory,
    );

    results.push({
      ...result,
      fileName: file.name,
    });

    console.log(
      `${file.name}: ${result.extractionStatus}`,
    );

    if (result.error) {
      console.error("Extraction error:", result.error);
    }
  }

  return results;
}
