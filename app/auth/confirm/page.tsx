
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function ConfirmInvitationPage() {
  const router = useRouter();
  const [message, setMessage] = useState("Verifying your invitation...");

  useEffect(() => {
    let active = true;

    async function verifyInvitation() {
      const supabase = createClient();

      // The browser Supabase client processes the session
      // returned in the URL fragment.
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (!active) return;

      if (sessionError || !session) {
        setMessage(
          "Your invitation could not be verified. Please request a new invitation."
        );
        return;
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (!active) return;

      if (userError || !user) {
        setMessage("Unable to verify your account. Please try again.");
        return;
      }

      router.replace("/set-password");
    }

    verifyInvitation();

    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--background)] p-6">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">
          ArchiveIQ
        </h1>

        <p className="mt-3 text-[var(--text-secondary)]">
          {message}
        </p>
      </div>
    </main>
  );
}
