import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  const baseUrl = process.env.GENERATE_PLAN_API_BASE_URL;
  if (!baseUrl) {
    return NextResponse.json(
      { error: "Design generation is not configured." },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (
    !body ||
    typeof body !== "object" ||
    !("design" in body) ||
    !body.design ||
    typeof body.design !== "object" ||
    Array.isArray(body.design)
  ) {
    return NextResponse.json(
      { error: "A generated design is required." },
      { status: 400 },
    );
  }

  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(
      `${baseUrl.replace(/\/+$/, "")}/api/design/generate-3d`,
    );
  } catch {
    return NextResponse.json(
      { error: "The design generation API URL is invalid." },
      { status: 500 },
    );
  }

  try {
    const upstreamResponse = await fetch(upstreamUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body.design),
      cache: "no-store",
    });

    if (!upstreamResponse.ok) {
      const details = await upstreamResponse.text();
      let message = details || `3D generation failed (${upstreamResponse.status}).`;
      try {
        const payload = JSON.parse(details) as { detail?: unknown; error?: unknown };
        if (typeof payload.detail === "string") message = payload.detail;
        else if (typeof payload.error === "string") message = payload.error;
      } catch {
        // Preserve plain-text error bodies from the design service.
      }
      return NextResponse.json(
        { error: message },
        { status: upstreamResponse.status },
      );
    }

    const model = await upstreamResponse.arrayBuffer();
    if (model.byteLength === 0) {
      return NextResponse.json(
        { error: "The design service returned an empty 3D model." },
        { status: 502 },
      );
    }

    return new NextResponse(model, {
      headers: {
        "Content-Type": "model/gltf-binary",
        "Content-Disposition": 'attachment; filename="generated-exterior.glb"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("3D generation proxy error:", error);
    return NextResponse.json(
      { error: "Could not connect to the design generation service." },
      { status: 502 },
    );
  }
}
