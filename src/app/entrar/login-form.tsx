"use client";

import { useActionState } from "react";
import { Icon } from "@/components/icons";
import { loginAction, type LoginState } from "./actions";

export function LoginForm() {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {});
  return (
    <form action={formAction} className="grid gap-4">
      <div>
        <label htmlFor="email" className="field-label">
          E-mail
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={state.email}
          required
          autoFocus
          className="input"
        />
      </div>
      <div>
        <label htmlFor="password" className="field-label">
          Senha
        </label>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
      </div>
      {state.error && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-err/30 bg-err/5 px-3 py-2.5 text-[13px]">
          <Icon name="alert" className="mt-0.5 size-4 text-err" />
          {state.error}
        </p>
      )}
      <button type="submit" className="btn btn-solid mt-1 w-full" disabled={pending}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
    </form>
  );
}
