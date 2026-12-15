import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export default async function NotFound() {
  const supabase = await createClient();

  const { data, error } = await supabase.auth.getClaims();

  const claims = data?.claims;

  if (error || !claims?.sub) {
    redirect("/login");
  }

  const { data: user } = await supabase
    .from("users")
    .select("role")
    .eq("id", claims.sub)
    .single();

  if (!user) {
    redirect("/login");
  }

  if (user.role === "admin") {
    redirect("/admin");
  }

  if (user.role === "architect") {
    redirect("/architect");
  }

  redirect("/login");
}
