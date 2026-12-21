"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import type { DxfViewer as DxfViewerInstance } from "dxf-viewer";

interface DxfViewerModalProps {
  file: Blob;
  filename: string;
  design: object;
  onClose: () => void;
}

export default function DxfViewerModal({
  file,
  filename,
  design,
  onClose,
}: DxfViewerModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<DxfViewerInstance | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [generating3D, setGenerating3D] = useState(false);
  const [generate3DError, setGenerate3DError] = useState("");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let active = true;
    let viewer: DxfViewerInstance | null = null;
    const fileUrl = URL.createObjectURL(file);

    setDownloadUrl(fileUrl);
    setLoading(true);
    setError("");

    void import("dxf-viewer")
      .then(async ({ DxfViewer }) => {
        if (!active) return;

        viewer = new DxfViewer(container, {
          autoResize: true,
        });
        viewerRef.current = viewer;

        if (!viewer.HasRenderer()) {
          throw new Error(
            "WebGL is unavailable, so the DXF cannot be displayed.",
          );
        }

        viewer.SetClearColor("#ffffff");
        await viewer.Load({ url: fileUrl, fonts: ["/fonts/DejaVuSans.ttf"] });
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load the DXF file.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      viewerRef.current = null;
      viewer?.Destroy();
      container.replaceChildren();
      URL.revokeObjectURL(fileUrl);
    };
  }, [file]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function generateExterior() {
    setGenerating3D(true);
    setGenerate3DError("");

    try {
      const response = await fetch("/api/design/generate-3d", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ design }),
      });

      if (!response.ok) {
        const details = await response.text();
        let message = details || "3D exterior generation failed.";
        try {
          const payload = JSON.parse(details) as { error?: unknown };
          if (typeof payload.error === "string") message = payload.error;
        } catch {
          // Keep the upstream error text when the response is not JSON.
        }
        throw new Error(message);
      }

      const model = await response.blob();
      if (model.size === 0) {
        throw new Error("The design service returned an empty 3D model.");
      }

      const modelUrl = URL.createObjectURL(model);
      const link = document.createElement("a");
      link.href = modelUrl;
      link.download = "generated-exterior.glb";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(modelUrl), 1000);
    } catch (generationError) {
      setGenerate3DError(
        generationError instanceof Error
          ? generationError.message
          : "3D exterior generation failed.",
      );
    } finally {
      setGenerating3D(false);
    }
  }

  function fitDrawing() {
    const viewer = viewerRef.current;
    const bounds = viewer?.GetBounds();
    if (!viewer || !bounds) return;

    const origin = viewer.GetOrigin();
    viewer.FitView(
      bounds.minX - origin.x,
      bounds.maxX - origin.x,
      bounds.minY - origin.y,
      bounds.maxY - origin.y,
    );
  }

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="dxf-viewer-title"
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--surface) shadow-2xl"
      >
        <header className="flex flex-col gap-3 border-b border-(--border) px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0">
            <h2
              id="dxf-viewer-title"
              className="truncate text-lg font-semibold"
            >
              DXF preview
            </h2>
            <p className="truncate text-sm text-(--muted-text)">{filename}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={generateExterior}
                disabled={generating3D}
                className="inline-flex items-center gap-2 rounded-lg border border-(--border) px-3 py-2 text-sm font-medium hover:bg-(--surface-secondary) disabled:cursor-wait disabled:opacity-50"
              >
                {generating3D ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {generating3D ? "Generating 3D…" : "Generate 3D Exterior"}
              </button>
              <a
                href={downloadUrl ?? undefined}
                download={filename}
                aria-disabled={!downloadUrl}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700 aria-disabled:pointer-events-none aria-disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                Download DXF
              </a>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={fitDrawing}
                disabled={loading || Boolean(error)}
                className="rounded-lg border border-(--border) px-3 py-2 text-sm font-medium hover:bg-(--surface-secondary) disabled:cursor-not-allowed disabled:opacity-50"
              >
                Fit drawing
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close DXF preview"
                className="rounded-lg p-2 text-(--muted-text) hover:bg-(--surface-secondary) hover:text-(--app-text)"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        </header>

        {generate3DError && (
          <p
            role="alert"
            className="border-b border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-400 sm:px-6"
          >
            {generate3DError}
          </p>
        )}

        <div className="relative h-[70vh] min-h-80 max-h-192 bg-white">
          <div
            ref={containerRef}
            role="img"
            aria-label="Generated DXF floor plan"
            className="h-full w-full"
          />
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/70 text-sm text-white">
              <Loader2 className="h-5 w-5 animate-spin" />
              Loading DXF…
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-red-300"
            >
              {error}
            </div>
          )}
        </div>

        <footer className="border-t border-(--border) px-4 py-2 text-xs text-(--muted-text) sm:px-6">
          Scroll to zoom and drag to pan.
        </footer>
      </section>
    </div>
  );
}
