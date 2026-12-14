
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
) {
  try {
    const { projectId } = await params;

    // Validate project ID
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(projectId)) {
      return NextResponse.json(
        { error: "Invalid project ID" },
        { status: 400 }
      );
    }

    const supabase = await createClient();

    // Verify authentication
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

    // Verify admin role
    const { data: profile, error: profileError } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profileError || profile?.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403 }
      );
    }

    // Verify project exists
    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("id, processing_status")
      .eq("id", projectId)
      .single();

    if (projectError || !project) {
      return NextResponse.json(
        { error: "Project not found" },
        { status: 404 }
      );
    }

    if (project.processing_status !== "pending" && project.processing_status !== "completed" && project.processing_status !== "failed") {
      return NextResponse.json(
        { error: "Project is already processing" },
        { status: 409 }
      );
    }

    // Enqueue the processing job
    const { data: messageId, error: queueError } = await supabase.rpc(
      "enqueue_project_processing",
      { p_project_id: projectId }
    );

    if (queueError) {
      console.error("Queue error:", queueError);

      return NextResponse.json(
        { error: "Failed to enqueue project processing" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      message: "Project queued for processing successfully",
      projectId,
      messageId,
    });
  } catch (error) {
    console.error("Processing API error:", error);

    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
