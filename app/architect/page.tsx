
import { requireRole } from "@/lib/auth";
import ThemeToggle from "@/components/theme-toggle";
import LogoutButton from "@/components/logout-button";
import ProjectSearch from "@/app/architect/components/project-search";
import Image from "next/image";

export default async function ArchitectDashboard() {
  const profile = await requireRole("architect");

  return (
    <main className="min-h-screen bg-(--app-bg) p-6 text-(--app-text) transition-colors duration-200 md:p-8">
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
          <LogoutButton />
        </div>
      </header>

      <section className="mt-8">
        <p className="text-sm text-(--muted-text)">Architect Workspace</p>
        <h2 className="mt-2 text-3xl font-semibold">
          Welcome, {profile.name}
        </h2>
        <p className="mt-2 text-sm text-(--muted-text)">
          Discover architectural projects using natural language.
        </p>
      </section>

      <ProjectSearch />
    </main>
  );
}
