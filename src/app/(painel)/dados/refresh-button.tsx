"use client";

import { useActionState } from "react";
import { Icon } from "@/components/icons";
import { refreshDataAction, type RefreshState } from "./actions";

export function RefreshButton({ label = "Atualizar dados" }: { label?: string }) {
  const [state, action, pending] = useActionState<RefreshState, FormData>(() => refreshDataAction(), {});
  return (
    <form action={action} className="flex items-center gap-3">
      {state.error && <span className="text-[12.5px] text-err">{state.error}</span>}
      <button type="submit" className="btn btn-sm" disabled={pending}>
        <Icon name="refresh" className={pending ? "size-4 animate-spin" : "size-4"} />
        {pending ? "Buscando na Meta…" : label}
      </button>
    </form>
  );
}
