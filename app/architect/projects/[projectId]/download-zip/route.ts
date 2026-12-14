
import { NextResponse } from "next/server";
import JSZip from "jszip";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> }
) {
  try {
    // Verify architect authentication
    await requireRole("architect");

    const { projectId } = await params;
    const supabase = await createClient();

    // Get project details
    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("id, name, storage_path")
      .eq("id", projectId)
      .single();

    if (projectError || !project) {
      return NextResponse.json(
        { error: "Project not found" },
        { status: 404 }
      );
    }

    // List project files from Supabase Storage
    const { data: files, error: storageError } = await supabase.storage
      .from("archiveiq-projects")
      .list(project.storage_path, {
        limit: 1000,
        sortBy: { column: "name", order: "asc" },
      });

    if (storageError) {
      return NextResponse.json(
        { error: "Failed to list project files" },
        { status: 500 }
      );
    }

    const actualFiles = (files ?? []).filter(
      (file) => file.id !== null && file.name !== ".emptyFolderPlaceholder"
    );

    if (actualFiles.length === 0) {
      return NextResponse.json(
        { error: "No files available for download" },
        { status: 404 }
      );
    }

    // Create ZIP archive
    const zip = new JSZip();

    const downloadResults = await Promise.all(
      actualFiles.map(async (file) => {
        const filePath = `${project.storage_path}/${file.name}`;

        const { data, error } = await supabase.storage
          .from("archiveiq-projects")
          .download(filePath);

        if (error || !data) {
          throw new Error(`Failed to download ${file.name}`);
        }

        return {
          name: file.name,
          content: await data.arrayBuffer(),
        };
      })
    );

    for (const file of downloadResults) {
      zip.file(file.name, file.content);
    }

    // Generate ZIP buffer
    const zipBuffer = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });

    const safeName = project.name.replace(/[^a-zA-Z0-9-_]/g, "_");

    return new NextResponse(new Uint8Array(zipBuffer), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${safeName}.zip"`,
        "Content-Length": String(zipBuffer.length),
      },
    });
  } catch (error) {
    console.error("ZIP download error:", error);

    return NextResponse.json(
      { error: "Failed to generate project ZIP" },
      { status: 500 }
    );
  }
}
