import type { SupabaseClient } from "@supabase/supabase-js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const BUCKET = "archiveiq-projects";

interface ProjectFile {
  name: string;
}

interface DownloadedFile {
  name: string;
  localPath: string;
}

export async function downloadProjectFiles(
  supabase: SupabaseClient,
  storagePath: string,
  files: ProjectFile[],
) {
  const directory = await mkdtemp(path.join(tmpdir(), "archiveiq-"));

  const downloadedFiles: DownloadedFile[] = [];

  try {
    for (const file of files) {
      const remotePath = `${storagePath}/${file.name}`;

      console.log(`Downloading: ${file.name}`);

      const { data, error } = await supabase.storage
        .from(BUCKET)
        .download(remotePath);

      if (error || !data) {
        throw new Error(
          `Failed to download ${file.name}: ${
            error?.message || "No file data returned"
          }`,
        );
      }

      const safeName = path.basename(file.name);

      if (safeName !== file.name || safeName === "." || safeName === "..") {
        throw new Error(`Invalid storage filename: ${file.name}`);
      }

      const localPath = path.join(directory, safeName);

      const buffer = Buffer.from(await data.arrayBuffer());

      await writeFile(localPath, buffer);

      downloadedFiles.push({
        name: file.name,
        localPath,
      });

      console.log(`Downloaded: ${file.name}`);
    }

    return {
      directory,
      files: downloadedFiles,
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
