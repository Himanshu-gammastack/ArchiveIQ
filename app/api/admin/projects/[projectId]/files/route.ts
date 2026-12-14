import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
) {
  try {
    const { projectId } = await params;
    if (!UUID.test(projectId)) {
      return NextResponse.json({ error: "Invalid project ID" }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { data: profile } = await supabase.from("users").select("role").eq("id", user.id).single();
    if (profile?.role !== "admin") {
      return NextResponse.json({ error: "Admin access required" }, { status: 403 });
    }

    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || !Array.isArray((body as { remove?: unknown }).remove) || !Array.isArray((body as { uploads?: unknown }).uploads) || !(body as { remove: unknown[] }).remove.every((name) => typeof name === "string" && name.length > 0 && !name.includes("/") && name !== "." && name !== "..") || !(body as { uploads: unknown[] }).uploads.every((upload) => upload && typeof upload === "object" && typeof (upload as { name?: unknown }).name === "string" && /^[A-Za-z0-9_.-]+$/.test((upload as { name: string }).name) && typeof (upload as { contentType?: unknown }).contentType === "string" && typeof (upload as { data?: unknown }).data === "string")) {
      return NextResponse.json({ error: "Invalid file changes" }, { status: 400 });
    }
    const remove = (body as { remove: string[] }).remove;
    const uploads = (body as { uploads: { name: string; contentType: string; data: string }[] }).uploads;
    if (remove.length === 0 && uploads.length === 0) {
      return NextResponse.json({ error: "No file changes provided" }, { status: 400 });
    }
    if (uploads.length > 100 || remove.length > 100) {
      return NextResponse.json({ error: "Too many file changes in one save" }, { status: 400 });
    }

    const { data: project, error: projectError } = await supabase
      .from("projects")
      .select("id, storage_path, processing_status")
      .eq("id", projectId)
      .single();
    if (projectError || !project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (project.processing_status === "processing") {
      return NextResponse.json({ error: "Project is currently processing. Try again when processing is complete." }, { status: 409 });
    }
    const originalStatus = project.processing_status;

    const bucket = supabase.storage.from("archiveiq-projects");
    const { data: currentFiles, error: listError } = await bucket.list(project.storage_path, { limit: 1000 });
    if (listError) {
      return NextResponse.json({ error: "Could not verify project files" }, { status: 500 });
    }
    const currentNames = new Set((currentFiles || []).filter((file) => file.id).map((file) => file.name));
    const uploadNames = uploads.map((upload) => upload.name);
    if (new Set(uploadNames).size !== uploadNames.length) {
      return NextResponse.json({ error: "Duplicate file names in upload list" }, { status: 400 });
    }
    if (remove.length > 0) {
      if (remove.some((name) => !currentNames.has(name))) {
        return NextResponse.json({ error: "One or more files are no longer in this project. Refresh and try again." }, { status: 409 });
      }
    }

    const decodedUploads: { name: string; contentType: string; bytes: Buffer }[] = [];
    try {
      for (const upload of uploads) {
        const bytes = Buffer.from(upload.data, "base64");
        if (bytes.length === 0 || bytes.length > 50 * 1024 * 1024) {
          return NextResponse.json({ error: "Each file must be smaller than 50 MB and cannot be empty" }, { status: 400 });
        }
        decodedUploads.push({ name: upload.name, contentType: upload.contentType, bytes });
      }
    } catch {
      return NextResponse.json({ error: "Invalid uploaded file data" }, { status: 400 });
    }

    const addedPaths: string[] = [];
    const replacedFiles: { path: string; bytes: Buffer; contentType: string }[] = [];
    for (const upload of decodedUploads) {
      const path = `${project.storage_path}/${upload.name}`;
      if (currentNames.has(upload.name)) {
        const { data: previous, error: downloadError } = await bucket.download(path);
        if (downloadError || !previous) {
          if (addedPaths.length > 0) await bucket.remove(addedPaths);
          return NextResponse.json({ error: `Could not preserve existing file ${upload.name}` }, { status: 500 });
        }
        replacedFiles.push({ path, bytes: Buffer.from(await previous.arrayBuffer()), contentType: (currentFiles || []).find((file) => file.name === upload.name)?.metadata?.mimetype || "application/octet-stream" });
      }
      const { error: uploadError } = await bucket.upload(path, upload.bytes, {
        upsert: true,
        contentType: upload.contentType || "application/octet-stream",
      });
      if (uploadError) {
        await restoreUploads(bucket, addedPaths, replacedFiles, originalStatus, supabase, projectId);
        return NextResponse.json({ error: `Could not upload ${upload.name}: ${uploadError.message}` }, { status: 500 });
      }
      if (!currentNames.has(upload.name)) addedPaths.push(path);
    }

    if (remove.length > 0) {
      const filesToRemove: { path: string; bytes: Buffer; contentType: string }[] = [];
      for (const name of remove) {
        const { data: previous, error: downloadError } = await bucket.download(`${project.storage_path}/${name}`);
        if (downloadError || !previous) {
          await restoreUploads(bucket, addedPaths, replacedFiles, originalStatus, supabase, projectId);
          return NextResponse.json({ error: `Could not preserve existing file ${name}` }, { status: 500 });
        }
        filesToRemove.push({ path: `${project.storage_path}/${name}`, bytes: Buffer.from(await previous.arrayBuffer()), contentType: (currentFiles || []).find((file) => file.name === name)?.metadata?.mimetype || "application/octet-stream" });
      }
      const { error: removeError } = await bucket.remove(remove.map((name) => `${project.storage_path}/${name}`));
      if (removeError) {
        await restoreUploads(bucket, addedPaths, replacedFiles, originalStatus, supabase, projectId);
        return NextResponse.json({ error: `Could not remove files: ${removeError.message}` }, { status: 500 });
      }
      replacedFiles.push(...filesToRemove);
    }

    const { data: savedFiles, error: savedFilesError } = await bucket.list(project.storage_path, {
      limit: 1000,
    });
    const savedFileCount = (savedFiles || []).filter((file) => file.id).length;
    if (savedFilesError || savedFileCount === 0) {
      await restoreUploads(bucket, addedPaths, replacedFiles, originalStatus, supabase, projectId);
      return NextResponse.json(
        { error: savedFilesError?.message || "No project files remain after the update." },
        { status: 500 },
      );
    }

    const { error: statusError } = await supabase
      .from("projects")
      .update({ processing_status: "pending" })
      .eq("id", projectId);
    if (statusError) {
      await restoreUploads(bucket, addedPaths, replacedFiles, originalStatus, supabase, projectId);
      return NextResponse.json({ error: "Files changed, but project could not be queued for processing." }, { status: 500 });
    }

    const { error: queueError } = await supabase.rpc("enqueue_project_processing", { p_project_id: projectId });
    if (queueError) {
      await restoreUploads(bucket, addedPaths, replacedFiles, originalStatus, supabase, projectId);
      return NextResponse.json({ error: "Files saved, but processing could not be queued. Retry processing from the project page." }, { status: 500 });
    }

    return NextResponse.json({ message: "File changes saved and project queued", projectId });
  } catch (error) {
    console.error("Update project files error:", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Internal server error" }, { status: 500 });
  }
}

async function restoreUploads(
  bucket: ReturnType<Awaited<ReturnType<typeof createClient>>["storage"]["from"]>,
  addedPaths: string[],
  replacedFiles: { path: string; bytes: Buffer; contentType: string }[],
  originalStatus: string,
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
) {
  if (addedPaths.length > 0) await bucket.remove(addedPaths);
  for (const file of replacedFiles) {
    await bucket.upload(file.path, file.bytes, { upsert: true, contentType: file.contentType });
  }
  await supabase.from("projects").update({ processing_status: originalStatus }).eq("id", projectId);
}
