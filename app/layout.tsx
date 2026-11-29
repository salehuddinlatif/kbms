import type { Metadata, Viewport } from "next";
import "./globals.css";
import { brand } from "@/lib/format";

export const metadata: Metadata = { title: `${brand.name} · KBMS`, manifest: "/manifest.webmanifest" };
export const viewport: Viewport = { themeColor: "#7a4b1e", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
