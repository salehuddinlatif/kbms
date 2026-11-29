export const rm = (n: number | string | null | undefined) =>
  n == null || n === "" ? "—" : "RM " + Number(n).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const qty = (n: number | string | null | undefined) =>
  n == null ? "—" : Number(n).toLocaleString("en-MY", { maximumFractionDigits: 3 });
export const date = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString("en-MY", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kuala_Lumpur" }) : "—";
export const dateTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString("en-MY", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kuala_Lumpur" }) : "—";
export const brand = {
  name: process.env.NEXT_PUBLIC_BRAND_NAME || "Your Brand",
  tagline: process.env.NEXT_PUBLIC_BRAND_TAGLINE || "",
  logo: toUrl(process.env.NEXT_PUBLIC_BRAND_LOGO),
};

// Logo can be a full URL or a file in /public (with or without the leading slash).
function toUrl(v: string | undefined) {
  if (!v) return "";
  return /^https?:\/\//.test(v) || v.startsWith("/") ? v : `/${v}`;
}
