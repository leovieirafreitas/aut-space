"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";

/** Link do post publicado, escrito por extenso, com botão de copiar. */
export function PostLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="mt-1 flex items-center gap-1.5">
      <a href={url} target="_blank" rel="noreferrer" className="truncate text-[12.5px] text-info hover:underline">
        {url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
      </a>
      <button
        type="button"
        className="flex-none rounded p-1 text-fg-3 hover:text-fg"
        aria-label="Copiar o link do post"
        title={copied ? "Copiado" : "Copiar link"}
        onClick={async () => {
          await navigator.clipboard.writeText(url).catch(() => {});
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        <Icon name={copied ? "check" : "layers"} className="size-3.5" />
      </button>
    </span>
  );
}
