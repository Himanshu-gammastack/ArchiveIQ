"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut, Loader2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export default function LogoutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleLogout() {
    setLoading(true);
    const supabase = createClient();
    const { error } = await supabase.auth.signOut();
    if (error) {
      setLoading(false);
      return;
    }
    router.replace("/login");
    router.refresh();
    setLoading(false)
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="inline-flex items-center gap-2 rounded-lg border border-(--border) bg-(--surface) px-3 py-2 text-sm font-medium text-(--app-text) transition hover:bg-(--surface-secondary) disabled:cursor-wait disabled:opacity-60"
    >
      {loading ? <Loader2 size={17} className="animate-spin" /> : <LogOut size={17} />}
      <span>{loading ? "Logging out…" : "Logout"}</span>
    </button>
  );
}
