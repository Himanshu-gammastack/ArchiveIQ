import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import ThemeToggle from "@/components/theme-toggle";
import LogoutButton from "@/components/logout-button";
import CreateProjectModal from "@/app/admin/components/create-project-modal";
import Link from "next/link";
import Image from "next/image";
import { Users } from "lucide-react";

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    completed: "bg-green-500/10 text-green-500",
    processing: "bg-yellow-500/10 text-yellow-500",
    pending: "bg-blue-500/10 text-blue-500",
    failed: "bg-red-500/10 text-red-500",
  };

  return (
    <span
      className={`rounded-full px-3 py-1 text-xs font-medium ${
        styles[status] || "bg-gray-500/10 text-gray-400"
      }`}
    >
      {status}
    </span>
  );
}

export default async function AdminDashboard() {
  const profile = await requireRole("admin");
  const supabase = await createClient();

  const { data: projects, error } = await supabase
    .from("projects")
    .select("id, name, description, processing_status, created_at")
    .order("created_at", { ascending: false });

  const projectList = projects || [];

  const totalProjects = projectList.length;
  const completed = projectList.filter(
    (project) => project.processing_status === "completed",
  ).length;
  const processing = projectList.filter(
    (project) => project.processing_status === "processing",
  ).length;
  const failed = projectList.filter(
    (project) => project.processing_status === "failed",
  ).length;
  const pending = projectList.filter(
    (project) => project.processing_status === "pending",
  ).length;

  const stats = [
    { label: "Total Projects", value: totalProjects },
    { label: "Completed", value: completed },
    { label: "Processing", value: processing },
    { label: "Pending", value: pending },
    { label: "Failed", value: failed },
  ];

  return (
    <main className="min-h-screen bg-(--app-bg) p-6 text-(--app-text) transition-colors duration-200 md:p-8">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-(--border) pb-6">
        <div className="flex items-center gap-2 text-2xl font-bold">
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
        </div>

        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link
            href="/admin/architects"
            className="inline-flex items-center gap-2 rounded-lg border border-(--border) bg-(--surface) px-4 py-2 mx-5 text-sm font-medium transition hover:bg-(--surface-secondary)"
          >
            <Users size={17} />
            Manage Architects
          </Link>
          <LogoutButton />
        </div>
      </header>

      {/* Welcome */}
      <section className="mt-8">
        <p className="text-sm text-(--muted-text)">Admin Dashboard</p>

        <h2 className="mt-2 text-3xl font-semibold">Welcome, {profile.name}</h2>

        <p className="mt-2 text-sm text-(--muted-text)">
          Manage architectural projects and monitor their processing.
        </p>
      </section>

      {/* Statistics */}
      <section className="mt-8">
        <h3 className="mb-4 text-lg font-semibold">Overview</h3>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {stats.map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-(--border) bg-(--surface) p-5"
            >
              <p className="text-sm text-(--muted-text)">{stat.label}</p>

              <p className="mt-3 text-3xl font-semibold">{stat.value}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Projects */}
      <section className="mt-10">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-xl font-semibold">Projects</h3>

            <p className="mt-1 text-sm text-(--muted-text)">
              View and manage all architectural projects.
            </p>
          </div>

          <CreateProjectModal />
        </div>

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-400">
            Failed to load projects: {error.message}
          </div>
        ) : projectList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-(--border) bg-(--surface) px-6 py-16 text-center">
            <h4 className="text-lg font-medium">No projects yet</h4>

            <p className="mt-2 text-sm text-(--muted-text)">
              Create your first project to get started with ArchiveIQ.
            </p>

            <div className="mt-5 flex justify-center">
              <CreateProjectModal />
            </div>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-(--border) bg-(--surface)">
            <div className="divide-y divide-(--border)">
              {projectList.map((project) => (
                <Link
                  href={`/admin/projects/${project.id}`}
                  key={project.id}
                  className="flex flex-col justify-between gap-4 p-5 transition hover:bg-(--surface-secondary) sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <h4 className="font-medium">{project.name}</h4>

                    <p className="mt-1 truncate text-sm text-(--muted-text)">
                      {project.description || "No description"}
                    </p>

                    <p className="mt-2 text-xs text-(--muted-text)">
                      Created:{" "}
                      {new Date(project.created_at).toLocaleDateString(
                        "en-IN",
                        {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        },
                      )}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <StatusBadge status={project.processing_status} />

                    <span className="text-xs text-(--muted-text)">
                      {project.id.slice(0, 8)}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
