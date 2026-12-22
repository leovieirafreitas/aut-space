import "server-only";
import { z } from "zod";
import { createMcpHandler } from "mcp-handler";
import { accountAccess, listAccounts, ownedAccountIds, type Account } from "./accounts";
import {
  countContacts,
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
import {
  cancelScheduledPost,
  createDirectReel,
  createScheduledPost,
  createUploadTarget,
  getScheduledPost,
  listScheduledPosts,
  updateScheduledPost,
  type PostKind,
} from "./agenda";
import { env } from "./env";
import { createMediaContainer, getContainerStatus } from "./instagram";
import { r2Enabled } from "./r2";
import { createUploadTicket } from "./upload-ticket";
import { formatDateTime } from "./format";
import { accountZone, parseLocalDateTime } from "./timezone";
import { getStoredDashboard, refreshDashboards } from "./insights";

/*
  Servidor MCP do Aut Space. O Claude (ou outro cliente MCP) conversa com o sistema por estas ferramentas.
  O acesso é conferido antes, na rota /api/mcp/[token], pela chave criada em Integrações.
*/

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

const CONTA = z
  .string()
  .optional()
  .describe("O @ da conta do Instagram. Obrigatório quando há mais de uma conta conectada (veja em resumo).");

/**
 * A conta que o pedido quer usar. Com uma só conectada, é ela. Com várias e sem dizer qual, devolve erro com a lista:
 * escolher sozinho poderia postar no perfil errado.
 */
async function pickAccount(conta: string | undefined): Promise<Account | string> {
  const accounts = (await listAccounts()).filter((a) => a.status !== "expired");
  if (accounts.length === 0) return "Nenhuma conta do Instagram conectada. Conecte em Contas no painel.";
  const names = accounts.map((a) => `@${a.username}`).join(", ");
  if (conta) {
    const wanted = conta.trim().replace(/^@/, "").toLowerCase();
    return accounts.find((a) => a.username.toLowerCase() === wanted) ?? `Não achei a conta @${wanted}. Contas conectadas: ${names}.`;
  }
  if (accounts.length > 1) return `Há mais de uma conta conectada: ${names}. Pergunte ao usuário em qual e passe o @ em \`conta\`.`;
  return accounts[0];
}

/** Contas de uma consulta: a pedida, ou todas quando o pedido não diz qual. */
async function accountsToRead(conta: string | undefined): Promise<{ ids: string[]; nameOf: (id: string) => string | null } | string> {
  const all = await listAccounts();
  const nameOf = (id: string) => all.find((a) => a.id === id)?.username ?? null;
  if (!conta) return { ids: await ownedAccountIds(), nameOf };
  const account = await pickAccount(conta);
  return typeof account === "string" ? account : { ids: [account.id], nameOf };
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
        const ids = await ownedAccountIds();
        const [accounts, flows, contacts] = await Promise.all([listAccounts(), listAutomations(ids), countContacts(ids)]);
        const totals = (list: typeof flows) => ({
          fluxos_ativos: list.filter((f) => f.active).length,
          fluxos_pausados: list.filter((f) => !f.active).length,
          directs_enviados: list.reduce((sum, f) => sum + f.sent, 0),
        });
        return json({
          contas: accounts.map((a) => ({
            username: a.username,
            seguidores: a.followersCount,
            posts: a.mediaCount,
            status: a.status,
            ...totals(flows.filter((f) => f.accountId === a.id)),
          })),
          ...totals(flows),
          contatos: contacts,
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
        inputSchema: z.object({ conta: CONTA, cursor: z.string().optional() }),
      },
      async ({ conta, cursor }) => {
        const account = await pickAccount(conta);
        if (typeof account === "string") return fail(account);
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
        description: "Fluxos de comentário → direct (Posts e Reels), com status e directs enviados. Sem `conta`, vêm os de todas.",
        inputSchema: z.object({ conta: z.string().optional(), arquivados: z.boolean().optional() }),
      },
      async ({ conta, arquivados }) => {
        const which = await accountsToRead(conta);
        if (typeof which === "string") return fail(which);
        const flows = await listAutomations(which.ids, { archived: Boolean(arquivados) });
        return json(
          flows.map((f) => ({
            id: f.id,
            conta: which.nameOf(f.accountId),
            nome: f.name,
            modelo: f.template,
            palavras: f.keywords,
            ativo: f.active,
            post: f.mediaPermalink,
            comentarios_que_bateram: f.matched,
            directs_enviados: f.sent,
            falhas: f.failed,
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
            erro: r.dmStatus === "pending" ? null : r.dmError,
            espera: r.dmStatus === "pending" ? r.dmError : null,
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
          "No modelo follow_gate (link só para seguidores), mensagem_portao e lembrete são obrigatórios. " +
          "No modelo story_reply (quem responde o story recebe o direct) não há post nem resposta pública.",
        inputSchema: z.object({
          conta: CONTA,
          modelo: z.enum(["link", "nudge", "follow_gate", "gift_followers", "story_reply", "custom"]),
          post_id: z.string().optional().describe("ID do post (listar_posts). Não usar no modelo story_reply."),
          nome: z.string().min(1).max(80),
          palavras: z.array(z.string()).max(20).describe("No story_reply pode ser vazio: vale para qualquer resposta ao story."),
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
        const account = await pickAccount(input.conta);
        if (typeof account === "string") return fail(account);
        const form = new FormData();
        form.set("template", input.modelo);
        form.set("accountId", account.id);
        if (input.modelo !== "story_reply" && !input.post_id) return fail("Faltou o post_id (use listar_posts).");
        if (input.modelo !== "story_reply" && input.palavras.length === 0) return fail("Coloque pelo menos uma palavra-chave.");
        form.set("mediaId", input.post_id ?? "");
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
          return json({ criado: true, id, conta: account.username, ativo: true, observacao: "Vale para comentários feitos a partir de agora." });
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
        description: "Pessoas que comentaram as palavras-chave, com interações e directs recebidos (mais recentes primeiro). Sem `conta`, vêm os de todas.",
        inputSchema: z.object({ conta: z.string().optional(), limite: z.number().int().min(1).max(500).optional() }),
      },
      async ({ conta, limite }) => {
        const which = await accountsToRead(conta);
        if (typeof which === "string") return fail(which);
        const contacts = await listContacts(which.ids, limite ?? 100);
        return json(
          contacts.map((c) => ({
            username: c.username,
            conta: c.accountUsername,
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
        inputSchema: z.object({ conta: CONTA, dias: z.union([z.literal(7), z.literal(30)]).optional() }),
      },
      async ({ conta, dias }) => {
        const account = await pickAccount(conta);
        if (typeof account === "string") return fail(account);
        let data = await getStoredDashboard(account.id, dias ?? 7);
        if (!data) {
          // Conta recém-conectada: busca na Meta agora e já deixa guardado.
          await refreshDashboards({ accountId: account.id });
          data = await getStoredDashboard(account.id, dias ?? 7);
        }
        if (!data) return fail("Os dados desta conta ainda não estão prontos. Tente de novo em um minuto.");
        return json({
          ...data,
          posts: data.posts.map((p) => ({ ...p, caption: p.caption?.slice(0, 120) ?? null, thumbnail: undefined })),
        });
      },
    );

    const KINDS: Record<string, PostKind> = { foto: "IMAGE", carrossel: "CAROUSEL", reel: "REELS", story: "STORIES" };
    const KIND_LABEL: Record<PostKind, string> = { IMAGE: "foto", CAROUSEL: "carrossel", REELS: "reel", STORIES: "story" };
    server.registerTool(
      "preparar_capa",
      {
        title: "Preparar capa do Reel",
        description:
          "Use quando a capa do Reel é um ARQUIVO de imagem no computador. Devolve um comando curl para enviar a imagem " +
          "(precisa ser JPEG; no Mac, converta PNG com: sips -s format jpeg capa.png --out capa.jpg) e o `capa_url` " +
          "para passar em preparar_envio_video ou agendar_post. Capa ideal: vertical 9:16, 1080 x 1920.",
        inputSchema: z.object({ tamanho_bytes: z.number().int().min(1).max(8 * 1024 * 1024) }),
      },
      async ({ tamanho_bytes }) => {
        try {
          const target = await createUploadTarget("image/jpeg", tamanho_bytes);
          return json({
            capa_url: target.publicUrl,
            comando: `curl -sS -X PUT -H "content-type: image/jpeg" -H "x-upsert: false" --data-binary @/caminho/da/capa.jpg "${target.uploadUrl}"`,
            como_usar: "Rode o comando trocando o caminho do arquivo. Depois passe capa_url em preparar_envio_video (arquivo) ou agendar_post (link).",
          });
        } catch (err) {
          return fail(`Não deu para preparar a capa: ${err instanceof Error ? err.message : "erro desconhecido"}`);
        }
      },
    );

    server.registerTool(
      "preparar_envio_video",
      {
        title: "Preparar envio de vídeo do computador",
        description:
          "Use quando o vídeo do Reel é um ARQUIVO no computador (não um link). Cria o envio na Meta já com a legenda " +
          "e devolve como enviar (um comando curl, ou um script Python): siga o `como_enviar` da resposta para mandar o vídeo " +
          "sem precisar de link público. Depois chame agendar_post como a resposta indicar. " +
          "O envio vale 2 horas para subir o arquivo.",
        inputSchema: z.object({
          conta: CONTA,
          tamanho_bytes: z.number().int().min(1).max(1024 * 1024 * 1024),
          legenda: z.string().max(2200).optional(),
          capa_url: z.string().url().optional().describe("Capa do Reel: endereço https público de um JPEG (ou o capa_url de preparar_capa)."),
        }),
      },
      async ({ conta, tamanho_bytes, legenda, capa_url }) => {
        if (capa_url && !capa_url.startsWith("https://")) return fail("A capa precisa estar em um endereço https público.");
        const account = await pickAccount(conta);
        if (typeof account === "string") return fail(account);
        // Armazenamento grande ligado: o arquivo sobe de uma vez e a Meta baixa pelo link. Sem limite de 20 horas.
        if (r2Enabled()) {
          try {
            const target = await createUploadTarget("video/mp4", tamanho_bytes);
            return json({
              conta: account.username,
              video_url: target.publicUrl,
              comando: `curl -sS --fail -X PUT -H "content-type: video/mp4" --upload-file /caminho/do/video.mp4 "${target.uploadUrl}" && echo ENVIO CONCLUIDO`,
              como_enviar:
                "Rode o comando trocando o caminho do arquivo (o endereço vale 2 horas). Depois chame agendar_post com tipo " +
                '"reel", a mesma conta, midias = [{ url: video_url, tipo: "video" }], a legenda, a data e, se houver, capa_url e fluxo. ' +
                "Não use `envio` neste caso. Para POSTAR AGORA, chame agendar_post SEM `quando`: o post sai em instantes. " +
                "Com `quando`, agenda com qualquer antecedência. Nos dois casos o arquivo é apagado do armazenamento depois de publicado.",
            });
          } catch (err) {
            return fail(`Não deu para preparar o envio: ${err instanceof Error ? err.message : "erro desconhecido"}`);
          }
        }
        try {
          const access = await accountAccess(account.id);
          const containerId = await createMediaContainer(access.token, access.igUserId, {
            media_type: "REELS",
            upload_type: "resumable",
            caption: legenda ?? "",
            share_to_feed: true,
            ...(capa_url ? { cover_url: capa_url } : {}),
          });
          const PART = 45 * 1024 * 1024;
          const previews: { uploadUrl: string; publicUrl: string }[] = [];
          for (let offset = 0; offset < tamanho_bytes; offset += PART) {
            previews.push(await createUploadTarget("video/mp4", Math.min(PART, tamanho_bytes - offset)));
          }
          const config = {
            forward: `${env.appUrl}/api/agenda/forward/${containerId}`,
            ticket: createUploadTicket(containerId),
            account: account.id,
            size: tamanho_bytes,
            part: PART,
            uploads: previews.map((p) => p.uploadUrl),
            parts: previews.map((p) => p.publicUrl),
          };
          const script = [
            "import json, sys, urllib.request, urllib.error",
            `C = json.loads(${JSON.stringify(JSON.stringify(config))})`,
            "f = open(sys.argv[1], 'rb'); f.seek(0, 2); size = f.tell()",
            "assert size == C['size'], f'tamanho diferente: {size} != {C[\"size\"]}'",
            "for i, url in enumerate(C['uploads']):",
            "    f.seek(i * C['part']); data = f.read(C['part'])",
            "    req = urllib.request.Request(url, data=data, method='PUT', headers={'content-type': 'video/mp4', 'x-upsert': 'false'})",
            "    print('parte', i + 1, 'de', len(C['uploads']), urllib.request.urlopen(req).status, flush=True)",
            "body = json.dumps({'accountId': C['account'], 'parts': C['parts'], 'size': C['size'], 'partSize': C['part']}).encode()",
            "import time",
            "erros = 0",
            "for tentativa in range(30):",
            "    req = urllib.request.Request(C['forward'], data=body, method='POST', headers={'x-upload-ticket': C['ticket'], 'content-type': 'application/json'})",
            "    try:",
            "        r = json.loads(urllib.request.urlopen(req, timeout=320).read())",
            "    except urllib.error.HTTPError as e:",
            "        print('erro', e.code, e.read().decode()[:300], flush=True); r = None",
            "    except Exception as e:",
            "        print('erro', e, flush=True); r = None",
            "    if r is None:",
            "        erros += 1",
            "        if erros >= 4: sys.exit('ENVIO NAO CONCLUIDO')",
            "        time.sleep(5 * erros); continue",
            "    print('meta', r, flush=True)",
            "    if r.get('complete'): print('ENVIO CONCLUIDO'); break",
            "    time.sleep(r.get('retryAfterMs', 0) / 1000)",
            "else:",
            "    sys.exit('ENVIO NAO CONCLUIDO')",
          ].join("\n");
          return json({
            conta: account.username,
            container_id: containerId,
            capa: capa_url ? "definida (passe o mesmo capa_url em agendar_post para ela aparecer na Agenda)" : "nenhuma: o Instagram usa um quadro do vídeo",
            como_enviar:
              "Salve `script_python` num arquivo (ex.: enviar.py) e rode: python3 enviar.py /caminho/do/video.mp4 . " +
              "Ele sobe o arquivo em partes e entrega para a Meta; termina com ENVIO CONCLUIDO. " +
              "Depois chame agendar_post com tipo \"reel\", a mesma conta e envio = { container_id } (sem midias).",
            script_python: script,
          });
        } catch (err) {
          return fail(`Não deu para preparar o envio: ${err instanceof Error ? err.message : "erro desconhecido"}`);
        }
      },
    );

    server.registerTool(
      "agendar_post",
      {
        title: "Publicar agora ou agendar post",
        description:
          "Publica AGORA (sem `quando`) ou agenda (com `quando`) uma foto, carrossel, Reel ou story no Instagram. " +
          "Se o usuário pedir para postar direto, não passe `quando`. " +
          "As mídias vão por endereço https público (imagem em JPEG, vídeo em MP4). Se o vídeo do Reel é um arquivo no " +
          "computador, use antes preparar_envio_video e passe `envio` aqui. " +
          "Foto = 1 imagem; reel = 1 vídeo; story = 1 imagem ou vídeo; carrossel = 2 a 10 itens. " +
          "`quando` é a data e hora no horário local do usuário (ex.: 2026-12-01T18:00, sem fuso: o sistema usa o fuso salvo na conta); sem `quando`, publica agora. " +
          "Opcional: `fluxo` liga uma automação de comentário → direct no post assim que ele for publicado. " +
          "Confirme com o usuário a conta, a legenda, a mídia e o horário antes de chamar.",
        inputSchema: z.object({
          conta: CONTA,
          tipo: z.enum(["foto", "carrossel", "reel", "story"]),
          midias: z.array(z.object({ url: z.string().url(), tipo: z.enum(["imagem", "video"]) })).max(10).optional(),
          capa_url: z
            .string()
            .url()
            .optional()
            .describe("Só para reel: capa em JPEG num endereço https público (ou o capa_url de preparar_capa)."),
          envio: z
            .object({ container_id: z.string().regex(/^\d{5,30}$/), previa: z.array(z.string().url()).max(25).optional() })
            .optional()
            .describe("Reel cujo arquivo foi enviado com preparar_envio_video (no lugar de midias)."),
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
        const account = await pickAccount(input.conta);
        if (typeof account === "string") return fail(account);
        const tz = accountZone(account);
        const trigger = input.fluxo
          ? {
              template: input.fluxo.modelo,
              keywords: input.fluxo.palavras,
              dmText: input.fluxo.mensagem,
              linkUrl: input.fluxo.link ?? null,
              publicReplyText: input.fluxo.resposta_publica ?? null,
              gateText: input.fluxo.mensagem_portao ?? null,
              nudgeText: input.fluxo.lembrete ?? null,
            }
          : null;
        if (input.envio) {
          if (input.tipo !== "reel") return fail("`envio` só vale para tipo reel.");
          try {
            const status = await getContainerStatus((await accountAccess(account.id)).token, input.envio.container_id);
            if (status.code === "ERROR" || status.code === "EXPIRED") {
              return fail(`A Meta recusou o vídeo: ${status.detail ?? status.code}. Prepare o envio de novo.`);
            }
            const created = await createDirectReel({
              accountId: account.id,
              containerId: input.envio.container_id,
              caption: input.legenda ?? null,
              scheduledAt: input.quando ? parseLocalDateTime(input.quando, tz) : null,
              fileName: null,
              posterUrl: input.capa_url ?? null,
              trigger,
            });
            return json({
              id: created.id,
              conta: account.username,
              situacao: input.quando ? "agendado" : "publicando agora",
              video_na_meta: status.code,
              quando: formatDateTime(new Date(created.scheduledAt), tz),
              fuso: tz,
              fluxo: input.fluxo ? "será ligado quando o post sair" : "nenhum",
              observacao: "A legenda é a que foi passada em preparar_envio_video.",
            });
          } catch (err) {
            return fail(`Não deu para agendar: ${err instanceof Error ? err.message : "erro desconhecido"}`);
          }
        }
        if (input.capa_url && input.tipo !== "reel") return fail("capa_url só vale para tipo reel.");
        if (!input.midias?.length) return fail("Faltou `midias` (links https) ou `envio` (arquivo enviado com preparar_envio_video).");
        const midias = input.midias;
        try {
          const created = await createScheduledPost({
            accountId: account.id,
            kind: KINDS[input.tipo],
            caption: input.legenda ?? null,
            media: midias.map((m, i) => ({
              url: m.url,
              type: m.tipo === "video" ? ("video" as const) : ("image" as const),
              ...(i === 0 && input.capa_url ? { cover: input.capa_url } : {}),
            })),
            scheduledAt: input.quando ? parseLocalDateTime(input.quando, tz) : null,
            trigger,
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
        inputSchema: z.object({ conta: CONTA }),
      },
      async ({ conta }) => {
        const account = await pickAccount(conta);
        if (typeof account === "string") return fail(account);
        const tz = accountZone(account);
        const posts = await listScheduledPosts(account.id);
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
      "editar_agendado",
      {
        title: "Editar post agendado",
        description:
          "Muda a legenda, o horário e/ou a capa (só Reel) de um post que ainda não saiu. Passe só o que vai mudar. " +
          "`quando` no horário local do usuário (ex.: 2026-12-01T18:00). `capa_url`: JPEG em endereço https público " +
          "(ou o capa_url de preparar_capa); `tirar_capa: true` remove a capa.",
        inputSchema: z.object({
          id: z.string().uuid(),
          legenda: z.string().max(2200).optional(),
          quando: z.string().optional(),
          capa_url: z.string().url().optional(),
          tirar_capa: z.boolean().optional(),
        }),
      },
      async ({ id, legenda, quando, capa_url, tirar_capa }) => {
        const before = await getScheduledPost(id);
        if (!before) return fail("Post não encontrado.");
        const account = (await listAccounts()).find((a) => a.id === before.accountId) ?? null;
        const tz = accountZone(account);
        try {
          await updateScheduledPost(id, {
            caption: legenda,
            scheduledAt: quando ? parseLocalDateTime(quando, tz) : null,
            coverUrl: capa_url ?? (tirar_capa ? null : undefined),
          });
          const post = await getScheduledPost(id);
          return json({
            id,
            conta: account?.username ?? null,
            editado: true,
            legenda: post?.caption?.slice(0, 160) ?? null,
            quando: post ? formatDateTime(new Date(post.scheduledAt), tz) : null,
            fuso: tz,
            capa: post?.media[0]?.cover ? "definida" : "nenhuma",
          });
        } catch (err) {
          return fail(`Não deu para editar: ${err instanceof Error ? err.message : "erro desconhecido"}`);
        }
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
  },
  {
    serverInfo: { name: "aut-space", version: "1.0.0" },
    instructions:
      "Aut Space automatiza o Instagram pela API oficial da Meta: comentário com palavra-chave vira direct. " +
      "Para criar um fluxo: listar_modelos → listar_posts → criar_fluxo. Para publicar: agendar_post (sempre confirme antes). " +
      "Pode haver até 3 contas do Instagram conectadas: com mais de uma, diga qual em `conta`. Responda ao usuário em português.",
  },
);
