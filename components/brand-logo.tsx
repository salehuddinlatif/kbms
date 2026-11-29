import { brand } from "@/lib/format";

/** Brand logo from NEXT_PUBLIC_BRAND_LOGO, or a letter tile when no logo is set. */
export function BrandLogo({ className = "h-9" }: { className?: string }) {
  if (brand.logo) return <img src={brand.logo} alt={brand.name} className={`${className} w-auto`} />;
  return (
    <div className={`${className} grid aspect-square place-items-center rounded-lg bg-[var(--brand)] text-sm font-bold text-white`}>
      {brand.name.slice(0, 1)}
    </div>
  );
}
