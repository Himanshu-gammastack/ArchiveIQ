import { requireRole } from "@/lib/auth";
import Link from "next/link";
import ThemeToggle from "@/components/theme-toggle";
import LogoutButton from "@/components/logout-button";
import CreateArchitectForm from "@/app/admin/components/create-architect-form";
import Image from "next/image";
import { ArrowLeft } from "lucide-react";

export default async function CreateArchitectPage() {
  await requireRole("admin");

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

      <section className="flex justify-between">
        <span>
          <h2 className="mt-6 text-3xl font-semibold">Invite Architect</h2>

          <p className="mt-2 text-sm text-(--muted-text)">
            Create an architect account and send an invitation email.
          </p>
        </span>

        <Link
          href="/admin/architects"
          className="inline-flex items-center gap-2 text-sm text-(--muted-text) transition hover:text-(--app-text)"
        >
          <ArrowLeft size={16} />
          Back to Architects
        </Link>
      </section>

      <CreateArchitectForm />
    </main>
  );
}
