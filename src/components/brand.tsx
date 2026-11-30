import Link from "next/link";
import { Icon } from "./icons";

/** Marca: o cubo do Aut Space e o nome em sans. */
export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2.5 no-underline">
      <Icon name="cube" className="size-[22px]" strokeWidth={1.5} />
      <span className="text-[15px] font-semibold tracking-[-0.01em]">Aut Space</span>
    </Link>
  );
}
