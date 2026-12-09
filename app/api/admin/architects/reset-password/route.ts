
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const Schema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const { data: profile } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profile?.role !== "admin") {
      return NextResponse.json(
        { error: "Only admins can reset passwords." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const validation = Schema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Invalid input." },
        { status: 400 }
      );
    }

    const { email, password } = validation.data;
    const adminClient = createAdminClient();

    const { data: userData, error: lookupError } =
      await adminClient.auth.admin.listUsers();

    if (lookupError) throw lookupError;

    const targetUser = userData.users.find(
      (item) => item.email?.toLowerCase() === email.toLowerCase()
    );

    if (!targetUser) {
      return NextResponse.json(
        { error: "Auth user not found." },
        { status: 404 }
      );
    }

    const { error: updateError } =
      await adminClient.auth.admin.updateUserById(
        targetUser.id,
        { password, email_confirm: true }
      );

    if (updateError) throw updateError;

    return NextResponse.json({
      message: "Password updated successfully."
    });
  } catch (error) {
    console.error("Password reset error:", error);

    return NextResponse.json(
      { error: "Failed to update password." },
      { status: 500 }
    );
  }
}
