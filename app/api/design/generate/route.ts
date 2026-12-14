import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const baseUrl = process.env.GENERATE_PLAN_API_BASE_URL as string;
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
    typeof (body as { query?: unknown }).query !== "string" ||
    !(body as { query: string }).query.trim()
  ) {
    return NextResponse.json({ error: "A design query is required." }, { status: 400 });
  }

  let upstreamUrl: URL;
  try {
    upstreamUrl = new URL(`${baseUrl.replace(/\/+$/, "")}/api/design/generate`);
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
      body: JSON.stringify({ query: (body as { query: string }).query.trim() }),
    });

    if (!upstreamResponse.ok) {
      const details = await upstreamResponse.text();
      return NextResponse.json(
        { error: details || `Design generation failed (${upstreamResponse.status}).` },
        { status: upstreamResponse.status },
      );
    }

    const dxf = await upstreamResponse.arrayBuffer();
    const contentType = upstreamResponse.headers.get("content-type") || "application/dxf";
    if (contentType.includes("application/json")) {
      return NextResponse.json(
        { error: "The design service returned JSON instead of a DXF file." },
        { status: 502 },
      );
    }

    return new NextResponse(dxf, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": 'attachment; filename="generated-design.dxf"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Design generation proxy error:", error);
    return NextResponse.json(
      { error: "Could not connect to the design generation service." },
      { status: 502 },
    );
  }
}
