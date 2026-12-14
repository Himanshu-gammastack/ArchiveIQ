import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
} from "lucide-react";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

interface PageProps {
  params: Promise<{
    projectId: string;
  }>;
}

function formatValue(value: unknown, suffix = "") {
  if (value === null || value === undefined || value === "") {
    return "Not specified";
  }

  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }

  return `${value}${suffix}`;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function formatFileSize(bytes?: number) {
  if (bytes === undefined || bytes === null) return "Unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;

  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default async function ArchitectProjectDetailsPage({
  params,
}: PageProps) {
  await requireRole("architect");

  const { projectId } = await params;
  const supabase = await createClient();

  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select(
      "id, name, description, storage_path, processing_status, created_at",
    )
    .eq("id", projectId)
    .single();

  if (projectError || !project) {
    notFound();
  }

  const { data: projectData, error: projectDataError } = await supabase
    .from("project_data")
    .select("parameters, design_description")
    .eq("project_id", projectId)
    .maybeSingle();

  if (projectDataError) {
    console.error("Project data fetch error:", projectDataError);
  }

  const { data: storageFiles, error: storageError } = await supabase.storage
    .from("archiveiq-projects")
    .list(project.storage_path, {
      limit: 100,
      sortBy: { column: "name", order: "asc" },
    });

  if (storageError) {
    console.error("Project files fetch error:", storageError);
  }

  const files = await Promise.all(
    (storageFiles ?? [])
      .filter((file) => file.name && file.name !== ".emptyFolderPlaceholder")
      .map(async (file) => {
        const filePath = `${project.storage_path}/${file.name}`;

        const { data: signedUrlData, error: signedUrlError } =
          await supabase.storage
            .from("archiveiq-projects")
            .createSignedUrl(filePath, 600);

        if (signedUrlError) {
          console.error(
            `Could not create URL for ${file.name}:`,
            signedUrlError,
          );
        }

        return {
          name: file.name,
          size: file.metadata?.size as number | undefined,
          mimeType: file.metadata?.mimetype as string | undefined,
          url: signedUrlData?.signedUrl ?? null,
        };
      }),
  );

  const parameters = projectData?.parameters as {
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
  } | null;

  const plot = parameters?.plot;

  const parameterItems = [
    {
      label: "Plot length",
      value: formatValue(plot?.length, " ft"),
    },
    {
      label: "Plot width",
      value: formatValue(plot?.width, " ft"),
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
    <main className="min-h-screen bg-(--app-bg) px-5 py-8 text-(--app-text) md:px-10">
      <div className="mx-auto max-w-6xl">
        <Link
          href="/architect"
          className="mb-8 inline-flex items-center gap-2 text-sm text-(--text-secondary) transition hover:text-(--app-text)"
        >
          <ArrowLeft size={16} />
          Back to search
        </Link>

        <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="mb-2 text-sm text-(--text-secondary)">
              Project details
            </p>

            <h1 className="text-3xl font-semibold tracking-tight">
              {project.name}
            </h1>

            {project.description && (
              <p className="mt-3 max-w-2xl text-sm leading-6 text-(--text-secondary)">
                {project.description}
              </p>
            )}
          </div>

          <span className="rounded-full border border-(--border) px-3 py-1.5 text-xs font-medium capitalize">
            {project.processing_status}
          </span>
        </div>

        <div className="mb-8 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-(--border) bg-(--surface) p-5">
            <p className="text-sm text-(--text-secondary)">Total files</p>
            <p className="mt-2 text-2xl font-semibold">{files.length}</p>
          </div>

          <div className="rounded-xl border border-(--border) bg-(--surface) p-5">
            <p className="text-sm text-(--text-secondary)">Created on</p>
            <p className="mt-2 text-lg font-semibold">
              {formatDate(project.created_at)}
            </p>
          </div>

          <div className="rounded-xl border border-(--border) bg-(--surface) p-5">
            <p className="text-sm text-(--text-secondary)">Project ID</p>
            <p className="mt-2 break-all font-mono text-xs">{project.id}</p>
          </div>
        </div>

        <section className="mb-8 rounded-xl border border-(--border) bg-(--surface) p-6">
          <div className="mb-6">
            <h2 className="text-lg font-semibold">Project parameters</h2>
            <p className="mt-1 text-sm text-(--text-secondary)">
              Extracted architectural information
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {parameterItems.map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-(--border) p-4"
              >
                <p className="text-xs text-(--text-secondary)">{item.label}</p>
                <p className="mt-2 text-base font-semibold">{item.value}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mb-8 rounded-xl border border-(--border) bg-(--surface) p-6">
          <div className="mb-5">
            <h2 className="text-lg font-semibold">Design description</h2>
            <p className="mt-1 text-sm text-(--text-secondary)">
              AI-generated consolidated project description
            </p>
          </div>

          {projectData?.design_description ? (
            <p className="whitespace-pre-wrap text-sm leading-7 text-(--text-secondary)">
              {projectData.design_description}
            </p>
          ) : (
            <p className="text-sm text-(--text-secondary)">
              No design description is available for this project.
            </p>
          )}
        </section>

        <section className="rounded-xl border border-(--border) bg-(--surface) p-6">
          <div className="flex justify-between items-start">
            <div className="mb-5 flex items-center gap-3">
              <FolderOpen size={21} />
              <div>
                <h2 className="text-lg font-semibold">
                  Original project files
                </h2>
                <p className="mt-1 text-sm text-(--text-secondary)">
                  Source files uploaded for this project
                </p>
              </div>
            </div>
            {files.length > 1 && (
              <a
                href={`/architect/projects/${projectId}/download-zip`}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
              >
                <Download className="h-4 w-4" />
                Download all files
              </a>
            )}
          </div>

          {storageError ? (
            <p className="text-sm text-red-500">
              Unable to load project files.
            </p>
          ) : files.length === 0 ? (
            <p className="text-sm text-(--text-secondary)">
              No files found for this project.
            </p>
          ) : (
            <div className="divide-y divide-(--border)">
              {files.map((file) => (
                <div
                  key={file.name}
                  className="flex flex-wrap items-center justify-between gap-4 py-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <FileText
                      size={20}
                      className="shrink-0 text-(--text-secondary)"
                    />

                    <div className="min-w-0">
                      <p className="break-all text-sm font-medium">
                        {file.name}
                      </p>
                      <p className="mt-1 text-xs text-(--text-secondary)">
                        {file.mimeType ?? "File"} · {formatFileSize(file.size)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {file.url ? (
                      <>
                        <a
                          href={file.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm text-(--app-text) transition hover:text-red-500"
                        >
                          <ExternalLink size={15} />
                          Open
                        </a>

                        <a
                          href={file.url}
                          download={file.name}
                          className="inline-flex items-center gap-1.5 text-sm text-(--text-secondary) transition hover:text-red-500"
                        >
                          <Download size={15} />
                          Download
                        </a>
                      </>
                    ) : (
                      <span className="text-xs text-red-500">
                        Link unavailable
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
