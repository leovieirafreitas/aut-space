"use client";

import { useActionState, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import type { InstagramMedia } from "@/lib/instagram";
import { findKeyword, parseKeywords, renderTemplate } from "@/lib/matching";
import { createAutomationAction, type FormState } from "../actions";
import { MediaThumb } from "../media-thumb";

type Props = {
  template: {
    id: string;
    gate: boolean;
    defaults: { name: string; keywords: string; dmText: string; publicReply: string; gateText?: string; nudgeText?: string };
  };
  account: { id: string; username: string };
  media: InstagramMedia[];
};

const EXAMPLE_USER = "ana.silva";

export function NewAutomationForm({ template, account, media }: Props) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(createAutomationAction, {});
  const [name, setName] = useState(template.defaults.name);
  const [mediaId, setMediaId] = useState(media[0]?.id ?? "");
  const [keywords, setKeywords] = useState(template.defaults.keywords);
  const [linkUrl, setLinkUrl] = useState("");
  const [dmText, setDmText] = useState(template.defaults.dmText);
  const [replyOn, setReplyOn] = useState(true);
  const [publicReply, setPublicReply] = useState(template.defaults.publicReply);
  const [testComment, setTestComment] = useState("");
  const [gateText, setGateText] = useState(template.defaults.gateText ?? "");
  const [nudgeText, setNudgeText] = useState(template.defaults.nudgeText ?? "");
  // Prévia do portão: simular quem já segue ou quem ainda não segue.
  const [simFollows, setSimFollows] = useState(false);

  const parsedKeywords = useMemo(() => parseKeywords(keywords), [keywords]);
  const exampleComment = testComment || `${parsedKeywords[0] ?? "QUERO"} por favor!`;
  const matched = findKeyword(exampleComment, parsedKeywords);
  const vars = { username: EXAMPLE_USER, link: linkUrl || "https://seulink.com" };
  const dmPreview = renderTemplate(
    linkUrl && !/\{\{\s*link\s*\}\}/i.test(dmText) ? `${dmText}\n{{link}}` : dmText,
    vars,
  );
  const selected = media.find((m) => m.id === mediaId);
  const gate = template.gate;

  return (
    <form action={formAction} className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <input type="hidden" name="template" value={template.id} />
      <input type="hidden" name="accountId" value={account.id} />
      <input type="hidden" name="mediaId" value={mediaId} />

      <div className="grid content-start gap-8">
        <Step n={1} title="Qual post?" hint={`Os ${media.length} posts mais recentes de @${account.username}.`}>
          {media.length === 0 ? (
            <p className="text-sm text-fg-3">Nenhum post encontrado nessa conta.</p>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6" role="radiogroup" aria-label="Post">
              {media.map((m) => {
                const active = m.id === mediaId;
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setMediaId(m.id)}
                      title={m.caption ?? undefined}
                      className={`relative block w-full rounded-xl p-0.5 transition ${active ? "bg-fg" : "bg-transparent hover:bg-line-2"}`}
                    >
                      <MediaThumb src={m.thumbnailUrl ?? m.mediaUrl} type={m.mediaType} className="aspect-square w-full" />
                      {active && (
                        <span className="absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-fg text-black">
                          <Icon name="check" className="size-3" strokeWidth={2.4} />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {selected && (
            <p className="mt-3 line-clamp-2 text-sm text-fg-3">
              {selected.caption ? `“${selected.caption}”` : "Post sem legenda"} · {selected.commentsCount ?? 0} comentários
            </p>
          )}
        </Step>

        <Step n={2} title="Quais palavras disparam?" hint="Separe por vírgula. Não importa maiúscula, minúscula ou acento.">
          <input
            name="keywords"
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            className="input"
            placeholder="QUERO, LINK, GUIA"
            required
          />
          {parsedKeywords.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {parsedKeywords.map((k) => (
                <span key={k} className="pill text-fg">
                  {k}
                </span>
              ))}
            </div>
          )}
        </Step>

        <Step
          n={3}
          title={gate ? "O link (para quem segue)" : "O direct"}
          hint={
            gate
              ? "Sai para quem já segue, ou assim que a pessoa seguir. Use {{username}} e {{link}}."
              : "Use {{username}} para o @ da pessoa e {{link}} onde o link deve aparecer."
          }
        >
          <label className="field-label" htmlFor="linkUrl">
            Link (opcional)
          </label>
          <input
            id="linkUrl"
            name="linkUrl"
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            className="input"
            placeholder="https://seusite.com/guia"
          />
          <label className="field-label mt-4" htmlFor="dmText">
            Mensagem
          </label>
          <textarea
            id="dmText"
            name="dmText"
            value={dmText}
            onChange={(e) => setDmText(e.target.value)}
            rows={5}
            maxLength={1000}
            className="input min-h-[132px] py-3 leading-relaxed"
            required
          />
          <p className="mt-1.5 text-right font-mono text-[11px] text-fg-3">{dmText.length}/1000</p>
        </Step>

        {gate && (
          <Step
            n={4}
            title="O portão (para quem ainda não segue)"
            hint="Essas mensagens vão com o botão “Já segui ✅”. Quando a pessoa toca, o Aut Space confere se ela segue: segue → recebe o link; não segue → recebe o lembrete com o botão de novo."
          >
            <label className="field-label" htmlFor="gateText">
              Primeira mensagem
            </label>
            <textarea
              id="gateText"
              name="gateText"
              value={gateText}
              onChange={(e) => setGateText(e.target.value)}
              rows={4}
              maxLength={1000}
              className="input min-h-[112px] py-3 leading-relaxed"
              required
            />
            <label className="field-label mt-4" htmlFor="nudgeText">
              Lembrete (tocou em “Já segui” sem seguir)
            </label>
            <textarea
              id="nudgeText"
              name="nudgeText"
              value={nudgeText}
              onChange={(e) => setNudgeText(e.target.value)}
              rows={3}
              maxLength={1000}
              className="input min-h-[92px] py-3 leading-relaxed"
              required
            />
            <p className="mt-2 text-sm text-fg-3">
              Enquanto a conversa estiver aberta (24h depois da última mensagem da pessoa), o Aut Space confere a cada
              minuto e manda o link sozinho assim que ela seguir.
            </p>
          </Step>
        )}

        <Step n={gate ? 5 : 4} title="Resposta pública" hint="Aparece embaixo do comentário, para todo mundo ver que funciona.">
          <label className="flex items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              name="publicReplyEnabled"
              checked={replyOn}
              onChange={(e) => setReplyOn(e.target.checked)}
              className="size-4 accent-white"
            />
            Responder o comentário em público
          </label>
          {replyOn && (
            <input
              name="publicReplyText"
              value={publicReply}
              onChange={(e) => setPublicReply(e.target.value)}
              maxLength={300}
              className="input mt-3"
            />
          )}
        </Step>

        <Step n={gate ? 6 : 5} title="Nome do gatilho" hint="Só para você achar depois.">
          <input name="name" value={name} onChange={(e) => setName(e.target.value)} className="input" required />
        </Step>

        {state.error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl border border-err/30 bg-err/5 px-4 py-3 text-sm">
            <Icon name="alert" className="mt-0.5 size-4 text-err" />
            {state.error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn btn-solid" disabled={pending || !mediaId}>
            <Icon name="bolt" />
            {pending ? "Ativando…" : "Ativar gatilho"}
          </button>
          <span className="text-sm text-fg-3">Vale para comentários feitos a partir de agora.</span>
        </div>
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start" aria-label="Prévia">
        <p className="eyebrow">Prévia ao vivo</p>
        <div className="card mt-3 overflow-hidden">
          <div className="border-b border-line p-4">
            <p className="font-mono text-[10.5px] tracking-[0.1em] text-fg-3 uppercase">Comentário no post</p>
            <div className="mt-3 flex items-start gap-2.5">
              <span className="grid size-7 flex-none place-items-center rounded-full bg-panel-2 font-mono text-[9px]">AS</span>
              <div className="min-w-0 text-sm">
                <span className="font-medium">{EXAMPLE_USER}</span>{" "}
                <input
                  value={testComment}
                  onChange={(e) => setTestComment(e.target.value)}
                  placeholder={exampleComment}
                  aria-label="Teste um comentário"
                  className="w-full border-0 border-b border-dashed border-line-2 bg-transparent p-0 text-fg-2 outline-none placeholder:text-fg-2 focus:border-fg-3"
                />
              </div>
            </div>
            <p className={`mt-3 inline-flex items-center gap-1.5 font-mono text-[11px] ${matched ? "text-ok" : "text-fg-3"}`}>
              <Icon name={matched ? "check" : "x"} className="size-3" />
              {matched ? `bateu com “${matched}”` : "não bate com nenhuma palavra"}
            </p>
            {matched && replyOn && publicReply && (
              <div className="mt-3 flex items-start gap-2.5 pl-6">
                <span className="grid size-6 flex-none place-items-center rounded-full bg-panel-2 font-mono text-[8px]">VC</span>
                <p className="text-sm text-fg-2">
                  <span className="font-medium text-fg">{account.username}</span>{" "}
                  {renderTemplate(publicReply, vars)}
                </p>
              </div>
            )}
          </div>
          <div className="p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[10.5px] tracking-[0.1em] text-fg-3 uppercase">Direct para @{EXAMPLE_USER}</p>
              {gate && (
                <div className="flex rounded-lg border border-line p-0.5 font-mono text-[10.5px]" role="group" aria-label="Simular">
                  {[
                    { value: false, label: "não segue" },
                    { value: true, label: "já segue" },
                  ].map((option) => (
                    <button
                      key={option.label}
                      type="button"
                      onClick={() => setSimFollows(option.value)}
                      aria-pressed={simFollows === option.value}
                      className={`rounded-md px-2 py-1 ${simFollows === option.value ? "bg-white/10 text-fg" : "text-fg-3"}`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {matched && gate && !simFollows ? (
              <div className="mt-3 grid gap-2">
                <Bubble>{renderTemplate(gateText, vars) || "…"}</Bubble>
                <QuickReply />
                <p className="text-right font-mono text-[10.5px] text-fg-3">ela toca em “Já segui ✅” sem seguir…</p>
                <Bubble>{renderTemplate(nudgeText, vars) || "…"}</Bubble>
                <QuickReply />
                <p className="text-right font-mono text-[10.5px] text-ok">…segue e toca de novo → recebe o link</p>
              </div>
            ) : matched ? (
              <div className="mt-3 max-w-[92%] rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 text-sm whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
                {dmPreview || "…"}
                <span className="mt-2 block border-t border-line pt-2 font-mono text-[10.5px] text-fg-3">
                  + link do post (a Meta anexa sozinha)
                </span>
              </div>
            ) : (
              <p className="mt-3 text-sm text-fg-3">Sem palavra-chave, sem direct.</p>
            )}
          </div>
        </div>
      </aside>
    </form>
  );
}

function Step({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-[11px] text-fg-3">0{n}</span>
        <div>
          <h2 className="font-sans text-[16px] font-medium">{title}</h2>
          {hint && <p className="text-sm text-fg-3">{hint}</p>}
        </div>
      </div>
      <div className="pl-8">{children}</div>
    </section>
  );
}

function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-[92%] rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 text-sm whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
      {children}
    </div>
  );
}

function QuickReply() {
  return (
    <span className="ml-1 inline-flex w-fit items-center rounded-full border border-info/40 px-3 py-1.5 text-[13px] text-info">
      Já segui ✅
    </span>
  );
}
