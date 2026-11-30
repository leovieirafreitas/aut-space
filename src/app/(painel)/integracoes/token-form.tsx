"use client";

import { useActionState, useState } from "react";
import { Icon } from "@/components/icons";
import { createTokenAction, type TokenState } from "./actions";

export function TokenForm() {
  const [state, formAction, pending] = useActionState<TokenState, FormData>(createTokenAction, {});
  const [copied, setCopied] = useState(false);

  if (state.url) {
    return (
      <div className="grid gap-3">
        <p className="text-[13.5px] text-fg-2">
          Copie agora: por segurança, o endereço completo <strong className="text-fg">não aparece de novo</strong>. Ele já
          contém a chave, então guarde como uma senha.
        </p>
        <div className="flex gap-2">
          <input readOnly value={state.url} className="input font-mono text-[12.5px]" onFocus={(e) => e.target.select()} />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(state.url!);
              setCopied(true);
            }}
          >
            <Icon name={copied ? "check" : "layers"} />
            {copied ? "Copiado" : "Copiar"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <div className="min-w-[220px] flex-1">
        <label htmlFor="name" className="field-label">
          Nome da chave
        </label>
        <input id="name" name="name" defaultValue="Claude" maxLength={60} className="input" />
      </div>
      <button type="submit" className="btn btn-solid" disabled={pending}>
        <Icon name="plus" />
        {pending ? "Criando…" : "Criar chave"}
      </button>
      {state.error && <p className="w-full text-[13px] text-err">{state.error}</p>}
    </form>
  );
}
