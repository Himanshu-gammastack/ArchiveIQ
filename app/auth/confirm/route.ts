
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");

  if (!code) {
    return NextResponse.redirect(
      new URL("/login?error=Invalid invitation link", request.url)
    );
  }

  const supabase = await createClient();

  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error("Invitation confirmation failed:", error);

    return NextResponse.redirect(
      new URL("/login?error=Invitation confirmation failed", request.url)
    );
  }

  return NextResponse.redirect(new URL("/set-password", request.url));
}
