"use client";

import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { removeAccountAction } from "../account-action";

/** Botão "Remover" de uma conta, com a janela que explica o que acontece antes de confirmar. */
export function RemoveAccount({
  account,
  activeFlows,
  pendingPosts,
  keepDays,
}: {
  account: { id: string; username: string };
  /** null: não deu para contar agora. */
  activeFlows: number | null;
  pendingPosts: number | null;
  keepDays: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  // Voltar no navegador com a janela aberta: o Next só esconde esta tela, e a janela escondida travaria os cliques nas outras.
  useLayoutEffect(() => {
    const element = dialog.current;
    return () => element?.close();
  }, []);
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => dialog.current?.showModal()}>
        Remover
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={title}
        // Clicar fora da janela fecha: o fundo escuro conta como o próprio dialog.
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
        className="m-auto w-[min(440px,calc(100vw-32px))] rounded-2xl border border-line-2 bg-panel p-0 text-fg shadow-2xl backdrop:bg-black/70"
      >
        <form action={removeAccountAction} className="grid gap-4 p-6">
          <input type="hidden" name="conta" value={account.id} />
          <h2 id={title} className="text-[17px] break-words">
            Remover @{account.username}?
          </h2>
          <ul className="grid list-disc gap-2 pl-4 text-sm text-fg-2">
            <li>
              {activeFlows === 0
                ? "A conta sai do painel e a vaga fica livre."
                : `As automações dela param na hora${activeFlows ? ` (${activeFlows} ${activeFlows === 1 ? "fluxo ativo" : "fluxos ativos"})` : ""} e a vaga fica livre.`}
            </li>
            {pendingPosts !== 0 && (
              <li className="text-warn">
                {pendingPosts === null
                  ? "Os posts agendados dela são cancelados e não voltam."
                  : pendingPosts === 1
                    ? "1 post agendado é cancelado e não volta."
                    : `${pendingPosts} posts agendados são cancelados e não voltam.`}
              </li>
            )}
            <li>
              Fluxos, contatos e histórico ficam guardados por {keepDays} dias. Conectando a conta de novo nesse prazo, eles
              voltam. Depois são apagados de vez.
            </li>
            <li>Nada muda no Instagram: posts, comentários e conversas continuam lá.</li>
          </ul>
          <Buttons close={() => dialog.current?.close()} />
        </form>
      </dialog>
    </>
  );
}

function Buttons({ close }: { close: () => void }) {
  const { pending } = useFormStatus();
  const sent = useRef(false);
  // Terminou e a conta continua aqui: não deu certo. Fecha para a pessoa ver o aviso na tela.
  useEffect(() => {
    if (sent.current && !pending) close();
    sent.current = pending;
  }, [pending, close]);
  return (
    <div className="flex justify-end gap-2 pt-1">
      <button type="button" className="btn" onClick={close} disabled={pending} autoFocus>
        Voltar
      </button>
      <button type="submit" className="btn btn-danger" disabled={pending}>
        {pending ? "Removendo…" : "Remover conta"}
      </button>
    </div>
  );
}
