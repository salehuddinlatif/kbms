import "server-only";
import { supabaseServer } from "./supabase/server";

/** Upload an evidence file (photo/PDF) to the private "evidence" bucket under the caller's org folder. */
export async function uploadEvidence(file: FormDataEntryValue | null, orgId: string, prefix: string): Promise<string | null> {
  if (!file || typeof file === "string" || file.size === 0) return null;
  if (file.size > 8 * 1024 * 1024) throw new Error("File too large (max 8 MB)");
  const sb = await supabaseServer();
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60);
  const path = `${orgId}/${prefix}/${crypto.randomUUID()}-${safe}`;
  const { error } = await sb.storage.from("evidence").upload(path, file, { contentType: file.type || undefined });
  if (error) throw new Error("Upload failed: " + error.message);
  return path;
}
