
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

type RouteContext = {
  params: Promise<{ projectId: string }>;
};

export async function DELETE(
  _request: NextRequest,
  { params }: RouteContext
) {
  try {
    const { projectId } = await params;

    // 1. Validate project ID.
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(projectId)) {
      return NextResponse.json(
        { error: "Invalid project ID" },
        { status: 400 }
      );
    }

    const supabase = await createClient();

    // 2. Verify authentication.
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // 3. Verify admin role.
    const { data: profile, error: profileError } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profileError || profile?.role !== "admin") {
      return NextResponse.json(
        { error: "Admin access required" },
        { status: 403 }
      );
    }

    // 4. Find project.
    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("id, storage_path")
      .eq("id", projectId)
      .single();

    if (projectError || !project) {
      return NextResponse.json(
        { error: "Project not found" },
        { status: 404 }
      );
    }

    // 5. Collect all files, including files in nested folders.
    const bucket = supabase.storage.from("archiveiq-projects");

    async function collectFiles(folderPath: string): Promise<string[]> {
      const filePaths: string[] = [];
      const limit = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await bucket.list(folderPath, {
          limit,
          offset,
        });

        if (error) {
          throw new Error(`Storage listing failed: ${error.message}`);
        }

        if (!data || data.length === 0) break;

        for (const item of data) {
          if (item.name === ".emptyFolderPlaceholder") continue;

          const itemPath = `${folderPath}/${item.name}`;

          // Folder entries have no file ID.
          if (!item.id) {
            const nestedFiles = await collectFiles(itemPath);
            filePaths.push(...nestedFiles);
          } else {
            filePaths.push(itemPath);
          }
        }

        if (data.length < limit) break;
        offset += data.length;
      }

      return filePaths;
    }

    const filePaths = await collectFiles(project.storage_path);

    // 6. Remove files in batches.
    for (let i = 0; i < filePaths.length; i += 100) {
      const batch = filePaths.slice(i, i + 100);

      const { error: removeError } = await bucket.remove(batch);

      if (removeError) {
        console.error("Storage deletion error:", removeError);

        return NextResponse.json(
          {
            error: "Could not delete all project files.",
            details: removeError.message,
          },
          { status: 500 }
        );
      }
    }

    // 7. Delete project record.
    // project_data is deleted automatically through ON DELETE CASCADE.
    const { error: deleteError } = await supabase
      .from("projects")
      .delete()
      .eq("id", projectId);

    if (deleteError) {
      console.error("Project deletion error:", deleteError);

      return NextResponse.json(
        {
          error: "Files were removed, but the project record could not be deleted.",
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      message: "Project deleted successfully",
      projectId,
      deletedFiles: filePaths.length,
    });
  } catch (error) {
    console.error("Delete project API error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Internal server error",
      },
      { status: 500 }
    );
  }
}
