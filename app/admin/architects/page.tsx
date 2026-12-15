
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import Image from "next/image";
import ThemeToggle from "@/components/theme-toggle";
import LogoutButton from "@/components/logout-button";
import { UserPlus, Users, ArrowLeft } from "lucide-react";

export default async function ArchitectsPage() {
  await requireRole("admin");

  const supabase = await createClient();

  const { data: architects, error } = await supabase
    .from("users")
    .select("id, name, username, email, created_at")
    .eq("role", "architect")
    .order("created_at", { ascending: false });

  const architectList = architects || [];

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
        <Link
          href="/admin"
          className="inline-flex items-center gap-2 text-sm text-(--muted-text) transition hover:text-(--app-text)"
        >
          <ArrowLeft size={16} />
          Back to Dashboard
        </Link>

        <div className="mt-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm text-(--muted-text)">Administration</p>
            <h2 className="mt-2 text-3xl font-semibold">
              Architect Management
            </h2>
            <p className="mt-2 text-sm text-(--muted-text)">
              Manage architect accounts and invitations.
            </p>
          </div>

          <Link
            href="/admin/architects/create"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-red-700"
          >
            <UserPlus size={17} />
            Invite Architect
          </Link>
        </div>
      </section>

      <section className="mt-8">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-(--surface) text-red-500">
            <Users size={21} />
          </div>

          <div>
            <p className="text-2xl font-semibold">{architectList.length}</p>
            <p className="text-sm text-(--muted-text)">Total Architects</p>
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-400">
            Failed to load architects: {error.message}
          </div>
        ) : architectList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-(--border) bg-(--surface) px-6 py-16 text-center">
            <Users className="mx-auto h-9 w-9 text-(--muted-text)" />

            <h3 className="mt-4 text-lg font-semibold">
              No architects yet
            </h3>

            <p className="mt-2 text-sm text-(--muted-text)">
              Invite your first architect to give them access to ArchiveIQ.
            </p>

            <Link
              href="/admin/architects/create"
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-red-600 px-5 py-3 text-sm font-medium text-white transition hover:bg-red-700"
            >
              <UserPlus size={17} />
              Invite Architect
            </Link>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-(--border) bg-(--surface)">
            <div className="divide-y divide-(--border)">
              {architectList.map((architect) => (
                <div
                  key={architect.id}
                  className="flex flex-col justify-between gap-3 p-5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <h3 className="font-medium">{architect.name}</h3>
                    <p className="mt-1 text-sm text-(--muted-text)">
                      {architect.email}
                    </p>
                    <p className="mt-1 text-xs text-(--muted-text)">
                      @{architect.username}
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    <span className="rounded-full bg-green-500/10 px-3 py-1 text-xs font-medium text-green-500">
                      Architect
                    </span>

                    <p className="mt-2 text-xs text-(--muted-text)">
                      Added:{" "}
                      {architect.created_at
                        ? new Date(architect.created_at).toLocaleDateString(
                            "en-IN",
                            {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            }
                          )
                        : "Unknown"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
