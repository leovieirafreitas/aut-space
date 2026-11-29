import Link from "next/link";
import { Icon } from "./icons";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-[9px] font-display text-[22px] leading-none no-underline">
      <Icon name="cube" className="size-5" strokeWidth={1.4} />
      Aut Space
    </Link>
  );
}
