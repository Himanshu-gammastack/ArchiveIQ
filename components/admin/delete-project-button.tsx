
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Trash2, X } from "lucide-react";

export default function DeleteProjectButton({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const router = useRouter();

  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleDelete() {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `/api/admin/projects/${projectId}`,
        { method: "DELETE" }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Failed to delete project.");
      }

      router.replace("/admin");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
      setLoading(false);
    }
  }

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm font-medium text-red-500 transition hover:bg-red-500/20"
      >
        <Trash2 size={16} />
        Delete Project
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-red-500/10 p-3 text-red-500">
                  <AlertTriangle size={22} />
                </div>

                <div>
                  <h2 className="font-semibold text-[var(--app-text)]">
                    Delete Project?
                  </h2>
                  <p className="text-xs text-[var(--muted-text)]">
                    This action cannot be undone.
                  </p>
                </div>
              </div>

              <button
                onClick={() => setIsOpen(false)}
                disabled={loading}
                aria-label="Close"
                className="rounded-lg p-2 text-[var(--muted-text)] hover:bg-[var(--surface-secondary)]"
              >
                <X size={18} />
              </button>
            </div>

            <p className="mt-5 text-sm text-[var(--muted-text)]">
              Are you sure you want to delete{" "}
              <strong className="text-[var(--app-text)]">
                {projectName}
              </strong>
              ?
            </p>

            <p className="mt-2 text-sm text-red-400">
              All uploaded files and associated project data will also be
              deleted.
            </p>

            {error && (
              <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-400">
                {error}
              </p>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setIsOpen(false)}
                disabled={loading}
                className="rounded-lg border border-[var(--border)] px-4 py-2.5 text-sm text-[var(--app-text)] hover:bg-[var(--surface-secondary)] disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                onClick={handleDelete}
                disabled={loading}
                className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 size={15} />
                {loading ? "Deleting..." : "Delete Project"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
