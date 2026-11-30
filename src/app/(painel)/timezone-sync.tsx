"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { saveTimeZoneAction } from "./timezone-action";

/** Confere o fuso do navegador com o salvo na conta. Se mudou (ex.: Manaus), salva e atualiza a tela. */
export function TimezoneSync({ saved }: { saved: string }) {
  const router = useRouter();
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz || tz === saved) return;
    saveTimeZoneAction(tz).then((changed) => {
      if (changed) router.refresh();
    });
  }, [saved, router]);
  return null;
}
