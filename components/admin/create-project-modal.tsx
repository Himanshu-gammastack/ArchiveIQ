"use client";

import { useState } from "react";
import { X, Plus } from "lucide-react";
import CreateProjectForm from "./create-project-form";
import { useRouter } from "next/navigation";

export default function CreateProjectModal() {
  const [isOpen, setIsOpen] = useState(false);
  const router = useRouter();

  return (
    <>
      <button
        onClick={() => setIsOpen(true)}
        className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-red-700"
      >
        <Plus size={18} />
        Create Project
      </button>

      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsOpen(false);
            }
          }}
        >
          <div className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-transperent p-5 shadow-2xl sm:p-7">
            <button
              onClick={() => setIsOpen(false)}
              className="absolute right-5 top-5 border border-(--border) bg-(--surface-secondary) rounded-lg p-2 text-(--muted-text) transition hover:bg-(--surface) hover:text-(--app-text)"
              aria-label="Close"
            >
              <X size={20} className="text-red-500" />
            </button>

            <CreateProjectForm
              onSuccess={() => {
                setIsOpen(false);
                router.refresh();
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}
