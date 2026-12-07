
import { requireRole } from "@/lib/auth";

export default async function ArchitectDashboard() {
  const profile = await requireRole("architect");

  return (
    <main className="min-h-screen bg-[#101010] p-8 text-white">
      <h1 className="text-3xl font-bold">
        Archive<span className="text-red-500">IQ</span>
      </h1>

      <div className="mt-10">
        <p className="text-gray-400">Architect Workspace</p>
        <h2 className="mt-2 text-2xl font-semibold">
          Welcome, {profile.name}
        </h2>
      </div>
    </main>
  );
}
