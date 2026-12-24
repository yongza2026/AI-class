import Image from "next/image";

/** Render the approved wordmark asset without altering its paths or animation. */
export function BrandMark({ className = "", priority = false }: { className?: string; priority?: boolean }) {
  return <span className={`brand-mark ${className}`.trim()}>
    <Image src="/poco-logo.svg" width={1600} height={623} alt="POCO" priority={priority}/>
  </span>;
}
