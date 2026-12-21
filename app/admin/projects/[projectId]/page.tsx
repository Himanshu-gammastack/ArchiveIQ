
import Link from "next/link";
import { notFound } from "next/navigation";
import Image from "next/image";
import {
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
} from "lucide-react";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import ThemeToggle from "@/components/theme-toggle";
import LogoutButton from "@/components/logout-button";
import DeleteProjectButton from "@/app/admin/components/delete-project-button";
import UpdateProjectFiles from "@/app/admin/components/update-project-files";

type PageProps = {
  params: Promise<{ projectId: string }>;
};

type ProjectParameters = {
  plot?: {
    length?: number | null;
    width?: number | null;
  };
  area?: number | null;
  bedrooms?: number | null;
  toilets?: number | null;
  floors?: number | null;
  vastu_compliant?: boolean | null;
  parking?: boolean | null;
};

function formatValue(value: unknown, suffix = "") {
  if (value === null || value === undefined || value === "") {
    return "Not specified";
  }

  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  return `${value}${suffix}`;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    completed: "bg-green-500/10 text-green-500",
    processing: "bg-yellow-500/10 text-yellow-500",
    pending: "bg-blue-500/10 text-blue-500",
    failed: "bg-red-500/10 text-red-500",
  };

  return (
    <span
      className={`rounded-full px-3 py-1 text-xs font-medium capitalize ${
        styles[status] || "bg-gray-500/10 text-gray-400"
      }`}
    >
      {status}
    </span>
  );
}

export default async function ProjectDetailsPage({
  params,
}: PageProps) {
  await requireRole("admin");

  const { projectId } = await params;
  const supabase = await createClient();

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .single();

  if (projectError || !project) {
    notFound();
  }

  // Fetch the consolidated AI analysis.
  const { data: projectData, error: projectDataError } = await supabase
    .from("project_data")
    .select("parameters, design_description")
    .eq("project_id", projectId)
    .maybeSingle();

  if (projectDataError) {
    console.error("Project data fetch error:", projectDataError);
  }

  // List original files from private storage.
  const { data: files, error: filesError } = await supabase.storage
    .from("archiveiq-projects")
    .list(project.storage_path, {
      limit: 100,
      sortBy: { column: "name", order: "asc" },
    });

  const validFiles = (files || []).filter(
    (file) =>
      file.name && file.name !== ".emptyFolderPlaceholder"
  );

  // Generate temporary signed URLs.
  const filesWithUrls = await Promise.all(
    validFiles.map(async (file) => {
      const filePath = `${project.storage_path}/${file.name}`;

      const { data, error } = await supabase.storage
        .from("archiveiq-projects")
        .createSignedUrl(filePath, 60 * 10);

      if (error) {
        console.error(`Signed URL error for ${file.name}:`, error);
      }

      return {
        name: file.name,
        size: file.metadata?.size || 0,
        contentType: file.metadata?.mimetype || "Unknown",
        url: data?.signedUrl || null,
      };
    })
  );

  const parameters = projectData?.parameters as
    | ProjectParameters
    | null;

  const parameterItems = [
    {
      label: "Plot length",
      value: formatValue(parameters?.plot?.length, " ft"),
    },
    {
      label: "Plot width",
      value: formatValue(parameters?.plot?.width, " ft"),
    },
    {
      label: "Area",
      value: formatValue(parameters?.area, " sq ft"),
    },
    {
      label: "Bedrooms",
      value: formatValue(parameters?.bedrooms),
    },
    {
      label: "Toilets",
      value: formatValue(parameters?.toilets),
    },
    {
      label: "Floors",
      value: formatValue(parameters?.floors),
    },
    {
      label: "Vastu compliant",
      value: formatValue(parameters?.vastu_compliant),
    },
    {
      label: "Parking",
      value: formatValue(parameters?.parking),
    },
  ];

  return (
    <main className="min-h-screen bg-(--app-bg) p-6 text-(--app-text) md:p-8">
      <div className="mx-auto max-w-7xl">
        {/* Header */}
        <header className="flex items-center justify-between border-b border-(--border) pb-6">
          <Link
            href="/admin"
            className="flex items-center gap-2.5 text-2xl font-bold"
          >
            <Image
              src="/ArchiveIQ-logo.png"
              alt="ArchiveIQ Logo"
              width={20}
              height={20}
              className="h-8 w-auto object-contain"
            />
            <span>
              Archive<span className="text-red-500">IQ</span>
            </span>
          </Link>

          <div className="flex items-center gap-3">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </header>

        {/* Project heading */}
        <section className="mt-8">
          <Link
            href="/admin"
            className="text-sm text-(--muted-text) hover:text-red-500"
          >
            ← Back to Dashboard
          </Link>

          <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-sm text-(--muted-text)">
                Project Details
              </p>

              <h1 className="mt-2 text-3xl font-semibold">
                {project.name}
              </h1>

              <p className="mt-2 max-w-2xl text-sm text-(--muted-text)">
                {project.description || "No description provided."}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={project.processing_status} />

              <DeleteProjectButton
                projectId={project.id}
                projectName={project.name}
              />
            </div>
          </div>
        </section>

        {/* Project overview */}
        <section className="mt-8 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-(--border) bg-(--surface) p-5">
            <p className="text-sm text-(--muted-text)">Total Files</p>
            <p className="mt-2 text-3xl font-semibold">
              {filesError ? "—" : validFiles.length}
            </p>
          </div>

          <div className="rounded-xl border border-(--border) bg-(--surface) p-5">
            <p className="text-sm text-(--muted-text)">Created</p>
            <p className="mt-2 text-lg font-semibold">
              {new Date(project.created_at).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          </div>

          <div className="rounded-xl border border-(--border) bg-(--surface) p-5">
            <p className="text-sm text-(--muted-text)">Project ID</p>
            <p className="mt-2 break-all text-sm font-medium">
              {project.id}
            </p>
          </div>
        </section>

        {/* Architectural parameters */}
        <section className="mt-10">
          <div className="mb-5">
            <h2 className="text-xl font-semibold">
              Project Parameters
            </h2>
            <p className="mt-1 text-sm text-(--muted-text)">
              Architectural information extracted by AI.
            </p>
          </div>

          {!projectData ? (
            <div className="rounded-xl border border-dashed border-(--border) bg-(--surface) p-8 text-center">
              <p className="font-medium">
                Analysis not available
              </p>
              <p className="mt-2 text-sm text-(--muted-text)">
                Project parameters will appear here after processing is completed.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {parameterItems.map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-(--border) bg-(--surface) p-5"
                >
                  <p className="text-sm text-(--muted-text)">
                    {item.label}
                  </p>
                  <p className="mt-2 text-xl font-semibold">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* AI design description */}
        <section className="mt-10">
          <div className="mb-5">
            <h2 className="text-xl font-semibold">
              Design Description
            </h2>
            <p className="mt-1 text-sm text-(--muted-text)">
              Consolidated AI-generated understanding of the project.
            </p>
          </div>

          <div className="rounded-xl border border-(--border) bg-(--surface) p-6">
            {projectData?.design_description ? (
              <p className="whitespace-pre-wrap text-sm leading-7 text-(--muted-text)">
                {projectData.design_description}
              </p>
            ) : (
              <p className="text-sm text-(--muted-text)">
                No design description available yet.
              </p>
            )}
          </div>
        </section>

        {/* Original files */}
        <section className="mt-10">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">

            <div className="flex items-center">
              <FolderOpen size={21} className="mr-3"/>
              <div>
                <h2 className="text-xl font-semibold">
                  Project Files
                </h2>
                <p className="mt-1 text-sm text-(--muted-text)">
                  Original files uploaded for this architectural project.
                </p>
              </div>
            </div>
            {!filesError && (
              <UpdateProjectFiles
                projectId={project.id}
                files={validFiles.map((file) => ({
                  name: file.name,
                  size: file.metadata?.size || 0,
                  contentType: file.metadata?.mimetype || "Unknown",
                }))}
              />
            )}
          </div>

          {filesError ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-400">
              Could not load files: {filesError.message}
            </div>
          ) : filesWithUrls.length === 0 ? (
            <div className="rounded-xl border border-dashed border-(--border) bg-(--surface) p-12 text-center">
              <p className="font-medium">No files found</p>
              <p className="mt-2 text-sm text-(--muted-text)">
                This project does not have any uploaded files yet.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-(--border) bg-(--surface)">
              <div className="divide-y divide-(--border)">
                {filesWithUrls.map((file) => (
                  <div
                    key={file.name}
                    className="flex flex-col justify-between gap-3 p-5 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText
                        size={20}
                        className="shrink-0 text-(--muted-text)"
                      />

                      <div className="min-w-0">
                        <p className="break-all font-medium">
                          {file.name}
                        </p>
                        <p className="mt-1 text-xs text-(--muted-text)">
                          {formatFileSize(file.size)} · {file.contentType}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-4">
                      {file.url ? (
                        <>
                          <a
                            href={file.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-red-500 hover:text-red-400"
                          >
                            <ExternalLink size={15} />
                            Open
                          </a>

                          <a
                            href={file.url}
                            download={file.name}
                            className="inline-flex items-center gap-1.5 text-sm font-medium text-(--muted-text) hover:text-red-500"
                          >
                            <Download size={15} />
                            Download
                          </a>
                        </>
                      ) : (
                        <span className="text-xs text-red-400">
                          URL unavailable
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
