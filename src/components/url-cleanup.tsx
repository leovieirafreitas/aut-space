"use client";

import { useEffect } from "react";

/** O login da Meta devolve a pessoa com "#_=_" no fim do endereço. Tiramos sem recarregar a página. */
export function UrlCleanup() {
  useEffect(() => {
    if (window.location.hash === "#_=_") {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }
  }, []);
  return null;
}
