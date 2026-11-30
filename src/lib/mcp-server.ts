import "server-only";
import { z } from "zod";
import { createMcpHandler } from "mcp-handler";
import { db } from "./db";
import { listAccounts } from "./accounts";
import {
  createAutomation,
  getAutomation,
  listAccountMediaPage,
  listAutomations,
  listContacts,
  listRuns,
  setAutomationActive,
  setAutomationArchived,
} from "./automations";
import { readFlowForm } from "./flow-input";
import { TEMPLATES } from "./templates";
import { cancelScheduledPost, createScheduledPost, listScheduledPosts, type PostKind } from "./agenda";
import { formatDateTime } from "./format";
import { getAccountTimeZone, parseLocalDateTime } from "./timezone";
import { getStoredDashboard, loadDashboard } from "./insights";

/*
  Servidor MCP do Aut Space. O Claude (ou outro cliente MCP) conversa com o sistema por estas ferramentas.
  O acesso é conferido antes, na rota /api/mcp/[token], pela chave criada em Integrações.
*/

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

async function firstAccount() {
  const accounts = (await listAccounts()).filter((a) => a.status !== "expired");
  return accounts[0] ?? null;
}

export const mcpHandler = createMcpHandler(
  (server) => {
    server.registerTool(
      "resumo",
      {
        title: "Resumo do Aut Space",
        description: "Contas do Instagram conectadas, número de fluxos ativos, directs enviados e contatos.",
        inputSchema: z.object({}),
      },
      async () => {
        const [accounts, flows, contacts] = await Promise.all([listAccounts(), listAutomations(), listContacts(1000)]);
        return json({
          contas: accounts.map((a) => ({ username: a.username, seguidores: a.followersCount, posts: a.mediaCount, status: a.status })),
          fluxos_ativos: flows.filter((f) => f.active).length,
          fluxos_pausados: flows.filter((f) => !f.active).length,
          directs_enviados: flows.reduce((sum, f) => sum + f.stats.sent, 0),
          contatos: contacts.length,
        });
      },
    );

    server.registerTool(
      "listar_modelos",
      {
        title: "Listar modelos",
        description: "Modelos de fluxo disponíveis (id, nome, objetivo) e os textos padrão de cada um.",
        inputSchema: z.object({}),
      },
      async () =>
        json(
          TEMPLATES.filter((t) => t.available).map((t) => ({
            id: t.id,
            nome: t.title,
            descricao: t.description,
            portao_de_seguidor: Boolean(t.gate),
            textos_padrao: t.defaults,
          })),
        ),
    );

    server.registerTool(
      "listar_posts",
      {
        title: "Listar posts e Reels",
        description: "Posts e Reels da conta, do mais novo para o mais velho. Use o id no criar_fluxo. Passe `cursor` para a próxima página.",
        inputSchema: z.object({ cursor: z.string().optional() }),
      },
      async ({ cursor }) => {
        const account = await firstAccount();
        if (!account) return fail("Nenhuma conta do Instagram conectada. Conecte em Contas no painel.");
        const page = await listAccountMediaPage(account.id, cursor);
        return json({
          conta: account.username,
          posts: page.media.map((m) => ({
            id: m.id,
            tipo: m.productType === "REELS" ? "REEL" : m.mediaType,
            legenda: m.caption?.slice(0, 160) ?? null,
            data: m.timestamp,
            comentarios: m.commentsCount,
            link: m.permalink,
          })),
          proximo_cursor: page.next,
        });
      },
    );

    server.registerTool(
      "listar_fluxos",
      {
        title: "Listar fluxos",
        description: "Fluxos de comentário → direct (Posts e Reels), com status e directs enviados.",
        inputSchema: z.object({ arquivados: z.boolean().optional() }),
      },
      async ({ arquivados }) => {
        const flows = await listAutomations({ archived: Boolean(arquivados) });
        return json(
          flows.map((f) => ({
            id: f.id,
            nome: f.name,
            modelo: f.template,
            palavras: f.keywords,
            ativo: f.active,
            post: f.mediaPermalink,
            comentarios_que_bateram: f.stats.matched,
            directs_enviados: f.stats.sent,
            falhas: f.stats.failed,
          })),
        );
      },
    );

    server.registerTool(
      "ver_fluxo",
      {
        title: "Ver fluxo",
        description: "Configuração completa de um fluxo e os 20 comentários mais recentes processados.",
        inputSchema: z.object({ id: z.string().uuid() }),
      },
      async ({ id }) => {
        const flow = await getAutomation(id);
        if (!flow) return fail("Fluxo não encontrado.");
        const runs = await listRuns(id, 20);
        return json({
          ...flow,
          registro: runs.map((r) => ({
            quem: r.commenterUsername,
            comentario: r.commentText,
            quando: r.commentedAt,
            direct: r.dmStatus,
            erro: r.dmError,
            resposta_publica: r.replyStatus,
          })),
        });
      },
    );

    server.registerTool(
      "criar_fluxo",
      {
        title: "Criar fluxo",
        description:
          "Cria um fluxo de comentário → direct num post. Use listar_modelos e listar_posts antes. " +
          "Em mensagem, use {{username}} para o @ da pessoa. Botões abrem links (até 3). " +
          "No modelo follow_gate (link só para seguidores), mensagem_portao e lembrete são obrigatórios.",
        inputSchema: z.object({
          modelo: z.enum(["link", "nudge", "follow_gate", "gift_followers", "custom"]),
          post_id: z.string(),
          nome: z.string().min(1).max(80),
          palavras: z.array(z.string()).min(1).max(20),
          mensagem: z.string().min(1).max(1000),
          botoes: z.array(z.object({ nome: z.string().max(20), link: z.string().url() })).max(3).optional(),
          resposta_publica: z.string().max(300).optional(),
          mensagem_portao: z.string().max(1000).optional(),
          lembrete: z.string().max(1000).optional(),
          mensagem_seguinte: z
            .object({
              texto: z.string().min(1).max(640),
              botao_resposta: z.string().max(20).optional(),
              botoes: z.array(z.object({ nome: z.string().max(20), link: z.string().url() })).max(3).optional(),
            })
            .optional(),
        }),
      },
      async (input) => {
        const account = await firstAccount();
        if (!account) return fail("Nenhuma conta do Instagram conectada.");
        const form = new FormData();
        form.set("template", input.modelo);
        form.set("accountId", account.id);
        form.set("mediaId", input.post_id);
        form.set("name", input.nome);
        form.set("keywords", input.palavras.join(","));
        form.set("dmText", input.mensagem);
        (input.botoes ?? []).forEach((b, i) => {
          form.set(`button-label-${i}`, b.nome);
          form.set(`button-url-${i}`, b.link);
        });
        if (input.resposta_publica) {
          form.set("publicReplyEnabled", "on");
          form.set("publicReplyText", input.resposta_publica);
        }
        if (input.mensagem_portao) form.set("gateText", input.mensagem_portao);
        if (input.lembrete) form.set("nudgeText", input.lembrete);
        if (input.mensagem_seguinte) {
          form.set("followupEnabled", "on");
          form.set("followupText", input.mensagem_seguinte.texto);
          form.set("followupLabel", input.mensagem_seguinte.botao_resposta ?? "Quero mais");
          (input.mensagem_seguinte.botoes ?? []).forEach((b, i) => {
            form.set(`followupButton-label-${i}`, b.nome);
            form.set(`followupButton-url-${i}`, b.link);
          });
        }
        const parsed = await readFlowForm(form);
        if ("error" in parsed) return fail(parsed.error);
        try {
          const id = await createAutomation(parsed.flow);
          return json({ criado: true, id, ativo: true, observacao: "Vale para comentários feitos a partir de agora." });
        } catch (err) {
          return fail(`Não deu para criar: ${err instanceof Error ? err.message : "erro desconhecido"}`);
        }
      },
    );

    server.registerTool(
      "ligar_fluxo",
      {
        title: "Ligar ou pausar fluxo",
        description: "Liga (ativo=true) ou pausa (ativo=false) um fluxo.",
        inputSchema: z.object({ id: z.string().uuid(), ativo: z.boolean() }),
      },
      async ({ id, ativo }) => {
        if (!(await getAutomation(id))) return fail("Fluxo não encontrado.");
        await setAutomationActive(id, ativo);
        return json({ id, ativo });
      },
    );

    server.registerTool(
      "arquivar_fluxo",
      {
        title: "Arquivar fluxo",
        description: "Arquiva um fluxo: ele para de rodar e sai da lista principal (dá para restaurar no painel).",
        inputSchema: z.object({ id: z.string().uuid() }),
      },
      async ({ id }) => {
        if (!(await getAutomation(id))) return fail("Fluxo não encontrado.");
        await setAutomationArchived(id, true);
        return json({ id, arquivado: true });
      },
    );

    server.registerTool(
      "listar_contatos",
      {
        title: "Listar contatos",
        description: "Pessoas que comentaram as palavras-chave, com interações e directs recebidos (mais recentes primeiro).",
        inputSchema: z.object({ limite: z.number().int().min(1).max(500).optional() }),
      },
      async ({ limite }) => {
        const contacts = await listContacts(limite ?? 100);
        return json(
          contacts.map((c) => ({
            username: c.username,
            interacoes: c.interactions,
            directs: c.dmSentCount,
            ultimo_comentario: c.lastCommentText,
            fluxo: c.lastAutomationName,
            ultima_vez: c.lastSeenAt,
          })),
        );
      },
    );

    server.registerTool(
      "ver_dados",
      {
        title: "Ver dados da conta",
        description:
          "Métricas do Instagram nos últimos 7 ou 30 dias (visualizações, alcance, interações por tipo, seguidores, " +
          "visitas ao perfil), comparadas com o período anterior, o desempenho de cada post e o funil das automações.",
        inputSchema: z.object({ dias: z.union([z.literal(7), z.literal(30)]).optional() }),
      },
      async ({ dias }) => {
        const data = (await getStoredDashboard(dias ?? 7)) ?? (await loadDashboard(dias ?? 7));
        if (!data) return fail("Nenhuma conta do Instagram conectada.");
        return json({
          ...data,
          posts: data.posts.map((p) => ({ ...p, caption: p.caption?.slice(0, 120) ?? null, thumbnail: undefined })),
        });
      },
    );

    const KINDS: Record<string, PostKind> = { foto: "IMAGE", carrossel: "CAROUSEL", reel: "REELS", story: "STORIES" };
    const KIND_LABEL: Record<PostKind, string> = { IMAGE: "foto", CAROUSEL: "carrossel", REELS: "reel", STORIES: "story" };
    server.registerTool(
      "agendar_post",
      {
        title: "Agendar ou publicar post",
        description:
          "Agenda (ou publica na hora) uma foto, carrossel, Reel ou story no Instagram. " +
          "As mídias precisam estar em endereços https públicos: imagem em JPEG, vídeo em MP4. " +
          "Foto = 1 imagem; reel = 1 vídeo; story = 1 imagem ou vídeo; carrossel = 2 a 10 itens. " +
          "`quando` é a data e hora no horário local do usuário (ex.: 2026-12-01T18:00, sem fuso: o sistema usa o fuso salvo na conta); sem `quando`, publica agora. " +
          "Opcional: `fluxo` liga uma automação de comentário → direct no post assim que ele for publicado. " +
          "Confirme com o usuário a legenda, a mídia e o horário antes de chamar.",
        inputSchema: z.object({
          tipo: z.enum(["foto", "carrossel", "reel", "story"]),
          midias: z.array(z.object({ url: z.string().url(), tipo: z.enum(["imagem", "video"]) })).min(1).max(10),
          legenda: z.string().max(2200).optional(),
          quando: z.string().optional(),
          fluxo: z
            .object({
              modelo: z.enum(["link", "nudge", "follow_gate", "gift_followers", "custom"]),
              palavras: z.array(z.string()).min(1).max(20),
              mensagem: z.string().min(1).max(1000),
              link: z.string().url().optional(),
              resposta_publica: z.string().max(300).optional(),
              mensagem_portao: z.string().max(1000).optional(),
              lembrete: z.string().max(1000).optional(),
            })
            .optional(),
        }),
      },
      async (input) => {
        const account = await firstAccount();
        if (!account) return fail("Nenhuma conta do Instagram conectada.");
        const tz = await getAccountTimeZone();
        try {
          const created = await createScheduledPost({
            accountId: account.id,
            kind: KINDS[input.tipo],
            caption: input.legenda ?? null,
            media: input.midias.map((m) => ({ url: m.url, type: m.tipo === "video" ? "video" : "image" })),
            scheduledAt: input.quando ? parseLocalDateTime(input.quando, tz) : null,
            trigger: input.fluxo
              ? {
                  template: input.fluxo.modelo,
                  keywords: input.fluxo.palavras,
                  dmText: input.fluxo.mensagem,
                  linkUrl: input.fluxo.link ?? null,
                  publicReplyText: input.fluxo.resposta_publica ?? null,
                  gateText: input.fluxo.mensagem_portao ?? null,
                  nudgeText: input.fluxo.lembrete ?? null,
                }
              : null,
          });
          return json({
            id: created.id,
            conta: account.username,
            situacao: input.quando ? "agendado" : "publicando agora (sai em segundos; vídeo pode levar alguns minutos)",
            quando: formatDateTime(new Date(created.scheduledAt), tz),
            fuso: tz,
            quando_utc: created.scheduledAt,
            fluxo: input.fluxo ? "será ligado quando o post sair" : "nenhum",
          });
        } catch (err) {
          return fail(`Não deu para agendar: ${err instanceof Error ? err.message : "erro desconhecido"}`);
        }
      },
    );

    server.registerTool(
      "listar_agendados",
      {
        title: "Listar posts agendados",
        description: "Posts da Agenda: os próximos a sair e os últimos publicados, cancelados ou com falha.",
        inputSchema: z.object({}),
      },
      async () => {
        const account = await firstAccount();
        if (!account) return fail("Nenhuma conta do Instagram conectada.");
        const [posts, tz] = await Promise.all([listScheduledPosts(account.id), getAccountTimeZone()]);
        return json(
          posts.map((p) => ({
            id: p.id,
            tipo: KIND_LABEL[p.kind],
            situacao: p.status,
            quando: formatDateTime(new Date(p.scheduledAt), tz),
            quando_utc: p.scheduledAt,
            legenda: p.caption?.slice(0, 160) ?? null,
            midias: p.media.length,
            link: p.permalink,
            erro: p.lastError,
            com_fluxo: p.hasTrigger,
          })),
        );
      },
    );

    server.registerTool(
      "cancelar_agendado",
      {
        title: "Cancelar post agendado",
        description: "Cancela um post que ainda não começou a ser publicado.",
        inputSchema: z.object({ id: z.string().uuid() }),
      },
      async ({ id }) => {
        const ok = await cancelScheduledPost(id);
        return ok ? json({ id, cancelado: true }) : fail("Esse post não existe ou já começou a ser publicado.");
      },
    );

    void db; // mantém o cliente aquecido entre chamadas
  },
  {
    serverInfo: { name: "aut-space", version: "1.0.0" },
    instructions:
      "Aut Space automatiza o Instagram pela API oficial da Meta: comentário com palavra-chave vira direct. " +
      "Para criar um fluxo: listar_modelos → listar_posts → criar_fluxo. Para publicar: agendar_post (sempre confirme antes). Responda ao usuário em português.",
  },
);
