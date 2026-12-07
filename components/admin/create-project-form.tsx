"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

const ALLOWED_EXTENSIONS = [
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "dwg",
  "dxf",
  "glb",
  "gltf",
  "obj",
  "stl",
  "ifc",
  "step",
  "stp",
  "fbx",
  "dgn",
];

type UploadResult = {
  name: string;
  status: "success" | "failed";
  message: string;
};

export default function CreateProjectForm({
  onSuccess,
}: {
  onSuccess?: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [message, setMessage] = useState("");

  function handleFileSelection(selectedFiles: FileList | null) {
    if (!selectedFiles) return;

    const selected = Array.from(selectedFiles);

    const validFiles = selected.filter((file) => {
      const extension = file.name.split(".").pop()?.toLowerCase();
      return extension && ALLOWED_EXTENSIONS.includes(extension);
    });

    if (validFiles.length !== selected.length) {
      setMessage(
        "Some files were skipped because their formats are unsupported.",
      );
    } else {
      setMessage("");
    }

    setFiles((previous) => {
      const combined = [...previous, ...validFiles];

      // Avoid adding the same filename twice.
      return combined.filter(
        (file, index, array) =>
          array.findIndex((item) => item.name === file.name) === index,
      );
    });
  }

  function removeFile(fileName: string) {
    setFiles((previous) => previous.filter((file) => file.name !== fileName));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!name.trim()) {
      setMessage("Project name is required.");
      return;
    }

    if (files.length === 0) {
      setMessage("Please select at least one file.");
      return;
    }

    setLoading(true);
    setMessage("");
    setResults([]);

    try {
      // 1. Create the project and its project_data record.
      const createResponse = await fetch("/api/admin/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
        }),
      });

      const created = await createResponse.json();

      if (!createResponse.ok) {
        throw new Error(created.error || "Project creation failed.");
      }

      const projectId = created.projectId;

      // 2. Verify project and retrieve its storage path.
      const verifyResponse = await fetch(
        `/api/admin/projects/${projectId}/upload`,
        { method: "POST" },
      );

      const verified = await verifyResponse.json();

      if (!verifyResponse.ok) {
        throw new Error(verified.error || "Project verification failed.");
      }

      // 3. Upload files directly to Supabase Storage.
      const supabase = createClient();
      const uploadResults: UploadResult[] = [];

      for (const file of files) {
        const safeName = file.name.normalize("NFKC").replace(/[^\w.-]+/g, "_");

        const filePath = `${verified.storagePath}/${safeName}`;

        const { error } = await supabase.storage
          .from("archiveiq-projects")
          .upload(filePath, file, {
            upsert: false,
            contentType: file.type || "application/octet-stream",
          });

        uploadResults.push({
          name: file.name,
          status: error ? "failed" : "success",
          message: error?.message || "Uploaded successfully",
        });

        setResults([...uploadResults]);
      }

      const successful = uploadResults.filter(
        (result) => result.status === "success",
      ).length;

      const failed = uploadResults.length - successful;

      setMessage(
        `Project created. ${successful} file(s) uploaded successfully, ${failed} failed.`,
      );

      if (failed === 0) {
        // Queue the project for background processing
        const processResponse = await fetch(
          `/api/admin/projects/${projectId}/process`,
          {
            method: "POST",
          },
        );

        const processData = await processResponse.json();

        if (!processResponse.ok) {
          setMessage(
            `Files uploaded, but processing could not be queued: ${
              processData.error || "Unknown error"
            }`,
          );
          return;
        }

        setMessage("Project uploaded and queued for processing successfully.");

        setName("");
        setDescription("");
        setFiles([]);
        onSuccess?.();
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Something went wrong.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="w-full max-w-2xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
      <h2 className="text-xl font-semibold text-[var(--app-text)]">
        Create New Project
      </h2>

      <p className="mt-1 text-sm text-[var(--muted-text)]">
        Add an architectural project and upload its associated files.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-5">
        <div>
          <label className="mb-2 block text-sm text-[var(--app-text)]">
            Project Name *
          </label>

          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Modern Villa"
            required
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--input-bg)] px-4 py-3 text-[var(--app-text)] outline-none"
          />
        </div>

        <div>
          <label className="mb-2 block text-sm text-[var(--app-text)]">
            Description
          </label>

          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Brief project description..."
            rows={3}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--input-bg)] px-4 py-3 text-[var(--app-text)] outline-none"
          />
        </div>

        <div>
          <label className="mb-2 block text-sm text-[var(--app-text)]">
            Project Files *
          </label>

          <input
            type="file"
            multiple
            accept={ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
            onChange={(event) => handleFileSelection(event.target.files)}
            className="block w-full text-sm text-[var(--muted-text)] file:mr-4 file:rounded-lg file:border-0 file:bg-[var(--surface-secondary)] file:px-4 file:py-2 file:text-[var(--app-text)]"
          />

          <p className="mt-2 text-xs text-[var(--muted-text)]">
            Supported: PDF, PNG, JPG, WEBP, DWG, DXF, GLB, GLTF, OBJ, STL, IFC,
            STEP, FBX and DGN.
          </p>
        </div>

        {files.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--app-text)]">
              Selected files ({files.length})
            </p>

            {files.map((file) => (
              <div
                key={file.name}
                className="flex items-center justify-between rounded-lg bg-[var(--surface-secondary)] px-3 py-2"
              >
                <span className="truncate text-sm text-[var(--app-text)]">
                  {file.name}
                </span>

                <button
                  type="button"
                  onClick={() => removeFile(file.name)}
                  disabled={loading}
                  className="ml-3 text-sm text-red-400 hover:text-red-300"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        {message && (
          <p className="text-sm text-[var(--muted-text)]">{message}</p>
        )}

        {results.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-[var(--app-text)]">
              Upload results
            </p>

            {results.map((result) => (
              <div
                key={result.name}
                className="flex justify-between gap-3 text-sm"
              >
                <span className="truncate text-[var(--app-text)]">
                  {result.name}
                </span>

                <span
                  className={
                    result.status === "success"
                      ? "text-green-500"
                      : "text-red-400"
                  }
                >
                  {result.status}
                </span>
              </div>
            ))}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-lg bg-red-600 px-4 py-3 font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Creating project and uploading..." : "Create Project"}
        </button>
      </form>
    </section>
  );
}
