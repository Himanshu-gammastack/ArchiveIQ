
import { requireRole } from "@/lib/auth";
import ThemeToggle from "@/components/theme-toggle";

export default async function ArchitectDashboard() {
  const profile = await requireRole("architect");

  return (
    <main className="min-h-screen bg-[var(--app-bg)] p-8 text-[var(--app-text)] transition-colors duration-200">
      <header className="flex items-center justify-between">
        <h1 className="text-3xl font-bold">
          Archive<span className="text-red-500">IQ</span>
        </h1>

        <ThemeToggle />
      </header>

      <section className="mt-10">
        <p className="text-[var(--muted-text)]">
          Architect Workspace
        </p>
        <h2 className="mt-2 text-2xl font-semibold">
          Welcome, {profile.name}
        </h2>
      </section>
    </main>
  );
}
