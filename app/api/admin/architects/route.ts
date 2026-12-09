import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const CreateArchitectSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  username: z
    .string()
    .trim()
    .min(3)
    .max(30)
    .regex(
      /^[a-zA-Z0-9_]+$/,
      "Username can only contain letters, numbers, and underscores.",
    ),
});

export async function POST(request: NextRequest) {
  try {
    // 1. Verify the requesting user.
    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 2. Verify admin role.
    const { data: profile, error: profileError } = await supabase
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profileError || profile?.role !== "admin") {
      return NextResponse.json(
        { error: "Only admins can invite architects." },
        { status: 403 },
      );
    }

    // 3. Validate request body.
    const body = await request.json();
    const validation = CreateArchitectSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid architect details.",
          details: validation.error.flatten(),
        },
        { status: 400 },
      );
    }

    const { name, email, username } = validation.data;

    // 4. Create the invitation.
    const adminClient = createAdminClient();

    const { data: inviteData, error: inviteError } =
      await adminClient.auth.admin.inviteUserByEmail(email, {
        data: {
          name,
          username,
        },
        redirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/confirm`,
      });

    if (inviteError || !inviteData.user) {
      return NextResponse.json(
        {
          error: inviteError?.message || "Failed to send invitation.",
        },
        { status: 400 },
      );
    }

    const invitedUserId = inviteData.user.id;

    // 5. Create the application profile.
    const { error: insertError } = await adminClient.from("users").insert({
      id: invitedUserId,
      name,
      username,
      email,
      role: "architect",
    });

    if (insertError) {
      // Roll back the Auth user if profile creation fails.
      const { error: deleteError } =
        await adminClient.auth.admin.deleteUser(invitedUserId);

      if (deleteError) {
        console.error("Failed to clean up invited user:", deleteError);
      }

      return NextResponse.json(
        {
          error: insertError.message,
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      {
        message: "Architect invitation sent successfully.",
        architect: {
          id: invitedUserId,
          name,
          email,
          username,
          role: "architect",
        },
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("Create architect error:", error);

    return NextResponse.json(
      { error: "An unexpected error occurred." },
      { status: 500 },
    );
  }
}
