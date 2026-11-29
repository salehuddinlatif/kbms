import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

// Opens a private evidence file through a short-lived signed URL. Storage RLS decides who may open it.
export async function GET(req: NextRequest) {
  const path = req.nextUrl.searchParams.get("path");
  if (!path) return new NextResponse("Missing path", { status: 400 });
  const sb = await supabaseServer();
  const { data, error } = await sb.storage.from("evidence").createSignedUrl(path, 300);
  if (error || !data) return new NextResponse("Not found or no access", { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
