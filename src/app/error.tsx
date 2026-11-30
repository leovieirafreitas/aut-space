"use client";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="wrap grid flex-1 place-content-center gap-4 py-24 text-center">
      <h1 className="page-title">Algo deu errado nesta tela</h1>
      <p className="mx-auto max-w-[52ch] text-fg-2">
        {error.digest ? `Código do erro: ${error.digest}. ` : ""}
        Os detalhes ficam no log do servidor.
      </p>
      <div>
        <button type="button" onClick={reset} className="btn">
          Tentar de novo
        </button>
      </div>
    </main>
  );
}
