"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";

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

type ExistingFile = { name: string; size: number; contentType: string };

export default function UpdateProjectFiles({
  projectId,
  files,
}: {
  projectId: string;
  files: ExistingFile[];
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [removedFiles, setRemovedFiles] = useState<string[]>([]);
  const [addedFiles, setAddedFiles] = useState<File[]>([]);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);
    const supported = selected.filter((file) => {
      const extension = file.name.split(".").pop()?.toLowerCase();
      return extension && ALLOWED_EXTENSIONS.includes(extension);
    });
    const currentNames = new Set([
      ...files
        .filter((file) => !removedFiles.includes(file.name))
        .map((file) => file.name),
      ...addedFiles.map((file) => file.name),
    ]);
    const unique = supported.filter((file) => !currentNames.has(file.name));

    setAddedFiles((previous) => [...previous, ...unique]);
    setMessage(
      supported.length !== selected.length
        ? "Some unsupported files were skipped."
        : "",
    );
    event.target.value = "";
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (removedFiles.length === 0 && addedFiles.length === 0) {
      setMessage("Make at least one file change before saving.");
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      const uploads = await Promise.all(
        addedFiles.map(async (file) => ({
          name: file.name.normalize("NFKC").replace(/[^\w.-]+/g, "_"),
          contentType: file.type || "application/octet-stream",
          data: await readFileAsBase64(file),
        })),
      );
      const response = await fetch(`/api/admin/projects/${projectId}/files`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remove: removedFiles, uploads }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Could not save file changes.");

      setMessage("File changes saved. Project queued for processing.");
      setEditing(false);
      setAddedFiles([]);
      setRemovedFiles([]);
      router.refresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save file changes.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {!editing ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="rounded-lg border border-(--border) px-4 py-2 text-sm font-medium hover:border-red-500 hover:text-red-500"
        >
          Update files
        </button>
      ) : (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) {
              setEditing(false);
              setAddedFiles([]);
              setRemovedFiles([]);
              setMessage("");
            }
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="update-project-files-title"
            onSubmit={save}
            className="my-auto w-full max-w-xl space-y-5 rounded-2xl border border-(--border) bg-(--surface) p-6 shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="update-project-files-title" className="text-xl font-semibold">Update project files</h2>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setAddedFiles([]);
                  setRemovedFiles([]);
                  setMessage("");
                }}
                disabled={saving}
                aria-label="Close dialog"
                className="rounded-lg px-2 py-1 text-xl leading-none text-(--muted-text) hover:bg-(--surface-secondary) hover:text-(--app-text) disabled:opacity-50"
              >
                ×
              </button>
            </div>
            <div className="max-h-[45vh] space-y-2 overflow-y-auto pr-1">
              {files.map((file) => {
                const removed = removedFiles.includes(file.name);
                return (
                  <div
                    key={file.name}
                    className="flex items-center justify-between gap-3 rounded-lg bg-(--surface-secondary) px-3 py-2"
                  >
                    <span
                      className={`min-w-0 truncate text-sm ${removed ? "text-(--muted-text) line-through" : ""}`}
                    >
                      {file.name}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        setRemovedFiles((previous) =>
                          removed
                            ? previous.filter((name) => name !== file.name)
                            : [...previous, file.name],
                        )
                      }
                      className="shrink-0 text-sm text-red-400 hover:text-red-300"
                    >
                      {removed ? "Keep" : "Remove"}
                    </button>
                  </div>
                );
              })}
              {addedFiles.map((file) => (
                <div
                  key={file.name}
                  className="flex items-center justify-between gap-3 rounded-lg bg-(--surface-secondary) px-3 py-2"
                >
                  <span className="min-w-0 truncate text-sm">
                    {file.name}{" "}
                    <span className="text-(--muted-text)">(new)</span>
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      setAddedFiles((previous) =>
                        previous.filter((item) => item.name !== file.name),
                      )
                    }
                    className="shrink-0 text-sm text-red-400"
                  >
                    Remove
                  </button>
                </div>
              ))}
              {files.length === 0 && addedFiles.length === 0 && (
                <p className="rounded-lg border border-dashed border-(--border) px-4 py-6 text-center text-sm text-(--muted-text)">No files added yet.</p>
              )}
            </div>
            <div>
              <label htmlFor="update-project-files-input" className="mb-2 block text-sm font-medium">Add files</label>
            <input
              id="update-project-files-input"
              ref={inputRef}
              type="file"
              multiple
              accept={ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(",")}
              onChange={chooseFiles}
              className="block w-full text-sm text-(--muted-text) file:mr-3 file:rounded-lg file:border-0 file:bg-(--surface-secondary) file:px-3 file:py-2 file:text-(--app-text)"
            />
            <p className="text-xs text-(--muted-text)">
              Save reprocesses all remaining project files.
            </p>
            </div>
            {message && (
              <p role="status" className="text-sm text-(--muted-text)">
                {message}
              </p>
            )}
            <div className="flex justify-end gap-3 border-t border-(--border) pt-4">
              <button type="button" onClick={() => { setEditing(false); setAddedFiles([]); setRemovedFiles([]); setMessage(""); }} disabled={saving} className="rounded-lg border border-(--border) px-4 py-2 text-sm font-medium hover:bg-(--surface-secondary) disabled:opacity-50">Cancel</button>
              <button type="submit" disabled={saving} className="rounded-lg bg-red-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? "Saving…" : "Save changes"}</button>
            </div>
          </form>
        </div>
      )}
      {!editing && message && (
        <p role="status" className="mt-2 text-sm text-(--muted-text)">
          {message}
        </p>
      )}
    </div>
  );
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string")
        return reject(new Error(`Could not read ${file.name}.`));
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}
