import { Suspense } from "react";
import type { Metadata } from "next";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { listApiTokens } from "@/lib/api-tokens";
import { formatDateTime } from "@/lib/format";
import { revokeTokenAction } from "./actions";
import { TokenForm } from "./token-form";

export const metadata: Metadata = { title: "Integrações" };

const TOOLS = [
  ["resumo", "Contas conectadas, fluxos ativos, directs e contatos"],
  ["listar_modelos", "Modelos disponíveis para criar fluxos"],
  ["listar_posts", "Posts e Reels recentes da conta (para escolher o post do fluxo)"],
  ["listar_fluxos", "Fluxos ativos ou arquivados, com directs enviados"],
  ["ver_fluxo", "Configuração e registro de um fluxo"],
  ["criar_fluxo", "Cria um fluxo (modelo, post, palavras, mensagens, botões)"],
  ["ligar_fluxo", "Liga ou pausa um fluxo"],
  ["arquivar_fluxo", "Arquiva um fluxo"],
  ["listar_contatos", "Quem interagiu pelos fluxos"],
  ["preparar_capa", "Envia a imagem de capa de um Reel"],
  ["preparar_envio_video", "Envia um vídeo do computador direto para a Meta (sem link público)"],
  ["agendar_post", "Agenda ou publica foto, carrossel, Reel ou story (com fluxo opcional)"],
  ["listar_agendados", "Posts agendados, publicados e com falha"],
  ["editar_agendado", "Muda a legenda, o horário ou a capa de um post que ainda não saiu"],
  ["cancelar_agendado", "Cancela um post que ainda não saiu"],
  ["ver_dados", "Alcance, interações, seguidores e desempenho de cada post (7 ou 30 dias)"],
];

export default function IntegrationsPage(props: PageProps<"/integracoes">) {
  return (
    <>
      <PageHeader
        title="Integrações"
        description="Conecte o Claude (ou outro cliente MCP) ao Aut Space para criar e acompanhar fluxos conversando."
      />
      <Suspense fallback={<div className="card h-[300px] animate-pulse" />}>
        <Content searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/integracoes">["searchParams"] }) {
  await requireSession();
  await applyAccountTimeZone();
  const [{ revogada }, tokens] = await Promise.all([searchParams, listApiTokens()]);

  return (
    <div className="grid gap-4">
      {revogada === "1" && (
        <Notice tone="ok" icon="check">
          Chave revogada. Quem usava esse endereço perdeu o acesso.
        </Notice>
      )}

      <section className="card p-5">
        <h2 className="section-title">Servidor MCP</h2>
        <p className="mt-1 mb-5 text-[13.5px] text-fg-2">
          Crie uma chave e use o endereço gerado no Claude. Cada chave é um acesso separado e pode ser revogada.
        </p>
        <TokenForm />
      </section>

      <section className="card">
        <h2 className="section-title border-b border-line px-5 py-3.5">Chaves ativas</h2>
        {tokens.length === 0 ? (
          <p className="px-5 py-6 text-[13.5px] text-fg-3">Nenhuma chave ainda.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Chave</th>
                <th>Criada</th>
                <th>Último uso</th>
                <th className="text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id}>
                  <td className="font-medium">{t.name}</td>
                  <td className="font-mono text-[12.5px] text-fg-2">{t.hint}</td>
                  <td className="text-fg-2">{formatDateTime(t.createdAt)}</td>
                  <td className="text-fg-2">{t.lastUsedAt ? formatDateTime(t.lastUsedAt) : "nunca"}</td>
                  <td className="text-right">
                    <form action={revokeTokenAction}>
                      <input type="hidden" name="id" value={t.id} />
                      <button type="submit" className="btn btn-ghost btn-sm btn-danger">
                        Revogar
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card p-5">
        <h2 className="section-title">Como conectar</h2>
        <ol className="mt-3 grid gap-3 text-[13.5px] text-fg-2">
          <li>
            <strong className="text-fg">Claude (site e app):</strong> Configurações → Conectores → Adicionar conector
            personalizado. Nome “Aut Space” e, na URL, o endereço gerado acima.
          </li>
          <li>
            <strong className="text-fg">Claude Code:</strong>{" "}
            <code className="kbd">claude mcp add --transport http aut-space ENDEREÇO</code>
          </li>
        </ol>
        <h3 className="mt-6 text-[13.5px] font-semibold">O que o Claude consegue fazer</h3>
        <ul className="mt-2 grid gap-1.5 text-[13px] text-fg-2">
          {TOOLS.map(([name, desc]) => (
            <li key={name}>
              <code className="kbd">{name}</code> {desc}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
