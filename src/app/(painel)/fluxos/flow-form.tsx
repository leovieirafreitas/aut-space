"use client";

import { useActionState, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import type { InstagramMedia } from "@/lib/instagram";
import { findKeyword, parseKeywords, renderTemplate } from "@/lib/matching";
import { createFlowAction, updateFlowAction, type FormState } from "./actions";
import { MediaThumb } from "@/components/media-thumb";
import { MediaPicker } from "./media-picker";

type Props = {
  template: {
    id: string;
    gate: boolean;
    /** Gatilho é a resposta a um story: não tem post nem resposta pública. */
    story?: boolean;
    defaults: { name: string; keywords: string; dmText: string; publicReply: string; gateText?: string; nudgeText?: string };
  };
  account: { id: string; username: string };
  media: InstagramMedia[];
  /** Editando um fluxo existente: id e valores atuais. */
  edit?: {
    id: string;
    name: string;
    mediaId: string;
    keywords: string;
    linkUrl: string;
    buttons: { label: string; url: string }[];
    followupText: string | null;
    followupButtons: { label: string; url: string }[];
    followupLabel: string | null;
    dmText: string;
    publicReply: string | null;
    gateText: string;
    nudgeText: string;
  };
};

const EXAMPLE_USER = "ana.silva";

export function FlowForm({ template, account, media, edit }: Props) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(edit ? updateFlowAction : createFlowAction, {});
  const [name, setName] = useState(edit?.name ?? template.defaults.name);
  const story = Boolean(template.story);
  /** Sem a etapa do post, as etapas seguintes sobem um número. */
  const step = (n: number) => (story ? n - 1 : n);
  const [mediaId, setMediaId] = useState(story ? "story" : (edit?.mediaId ?? media[0]?.id ?? ""));
  // Palavras-chave como etiquetas: digita, Enter (ou vírgula) adiciona.
  const [tags, setTags] = useState<string[]>(() => parseKeywords(edit?.keywords ?? template.defaults.keywords));
  const [draft, setDraft] = useState("");
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const addTags = (text: string) => {
    const typed = parseKeywords(text);
    const repeated = typed.filter((k) => tags.includes(k));
    setTags(parseKeywords([...tags, ...typed].join(",")));
    setDraft("");
    setTagNotice(repeated.length ? `“${repeated.join("”, “")}” já está na lista.` : null);
  };
  const [buttons, setButtons] = useState<ButtonRow[]>(() =>
    edit?.buttons?.length ? edit.buttons : [{ label: template.gate ? "Abrir o link" : "Abrir o link", url: "" }],
  );
  const linkUrl = buttons.find((b) => b.url.trim())?.url.trim() ?? "";
  const [followOn, setFollowOn] = useState(Boolean(edit?.followupText));
  const [followupText, setFollowupText] = useState(edit?.followupText ?? "Quer receber uma análise gratuita do seu perfil? É só tocar abaixo.");
  const [followupLabel, setFollowupLabel] = useState(edit?.followupLabel ?? "Quero a análise");
  const [followupButtons, setFollowupButtons] = useState<ButtonRow[]>(() =>
    edit?.followupButtons?.length ? edit.followupButtons : [{ label: "Falar no WhatsApp", url: "" }],
  );
  const [dmText, setDmText] = useState(edit ? edit.dmText.replace(/\n?\{\{\s*link\s*\}\}\s*$/i, "") : template.defaults.dmText);
  const [replyOn, setReplyOn] = useState(story ? false : edit ? edit.publicReply !== null : true);
  const [publicReply, setPublicReply] = useState(edit?.publicReply ?? template.defaults.publicReply);
  const [testComment, setTestComment] = useState("");
  // Grade com os 12 posts mais recentes; os outros ficam na janela "Ver mais posts".
  const [gridMedia, setGridMedia] = useState(() => media.slice(0, 12));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gateText, setGateText] = useState(edit?.gateText ?? template.defaults.gateText ?? "");
  const [nudgeText, setNudgeText] = useState(edit?.nudgeText ?? template.defaults.nudgeText ?? "");
  // Prévia do portão: simular quem já segue ou quem ainda não segue.
  const [simFollows, setSimFollows] = useState(false);

  const parsedKeywords = useMemo(() => parseKeywords([...tags, draft].join(",")), [tags, draft]);
  const exampleComment = testComment || `${parsedKeywords[0] ?? "QUERO"} por favor!`;
  const matched = story && parsedKeywords.length === 0 ? "qualquer resposta" : findKeyword(exampleComment, parsedKeywords);
  const vars = { username: EXAMPLE_USER, link: linkUrl || "https://seulink.com" };
  // Com botões, o link vai nos botões: o texto aparece sem o {{link}}.
  const linkButtons = buttons.filter((b) => b.url.trim());
  const dmPreview = renderTemplate(dmText, { ...vars, link: linkButtons.length ? "" : vars.link });
  const selected = gridMedia.find((m) => m.id === mediaId) ?? media.find((m) => m.id === mediaId);
  const gate = template.gate;

  return (
    <form action={formAction} className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      <input type="hidden" name="template" value={template.id} />
      {edit && <input type="hidden" name="id" value={edit.id} />}
      <input type="hidden" name="accountId" value={account.id} />
      <input type="hidden" name="mediaId" value={mediaId} />

      <div className="grid content-start gap-4">
        {!story && (
        <Step n={1} title="Qual post?" hint={`Os posts mais recentes de @${account.username}. Use “Ver mais posts” para os antigos.`}>
          {media.length === 0 ? (
            <p className="text-sm text-fg-3">Nenhum post encontrado nessa conta.</p>
          ) : (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6" role="radiogroup" aria-label="Post">
              {gridMedia.map((m) => {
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
          <button type="button" onClick={() => setPickerOpen(true)} className="btn btn-sm mt-3">
            <Icon name="grid" />
            Ver mais posts
          </button>
          {pickerOpen && (
            <MediaPicker
              accountId={account.id}
              selectedId={mediaId}
              onClose={() => setPickerOpen(false)}
              onPick={(m) => {
                setMediaId(m.id);
                setGridMedia((prev) => [m, ...prev.filter((x) => x.id !== m.id)].slice(0, 12));
                setPickerOpen(false);
              }}
            />
          )}
          {selected && (
            <p className="mt-3 line-clamp-2 text-sm text-fg-3">
              {selected.caption ? `“${selected.caption}”` : "Post sem legenda"} · {selected.commentsCount ?? 0} comentários
            </p>
          )}
        </Step>
        )}

        <Step
          n={step(2)}
          title={story ? "Quais respostas disparam?" : "Quais palavras disparam?"}
          hint={
            story
              ? "Deixe sem palavra para valer para qualquer resposta ao story. Ou digite a palavra e aperte Enter."
              : "Digite a palavra e aperte Enter. Não importa maiúscula, minúscula ou acento."
          }
        >
          <input type="hidden" name="keywords" value={parsedKeywords.join(", ")} />
          <div className="flex gap-2">
            <input
              value={draft}
              onChange={(e) => {
                const value = e.target.value;
                if (value.includes(",")) addTags(value);
                else setDraft(value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "NumpadEnter") {
                  e.preventDefault();
                  if (e.nativeEvent.isComposing) return;
                  if (draft.trim()) addTags(draft);
                } else if (e.key === "Backspace" && !draft && tags.length) {
                  setTags(tags.slice(0, -1));
                }
              }}
              placeholder="Digite a palavra e aperte Enter"
              aria-label="Nova palavra-chave"
              enterKeyHint="done"
              className="input flex-1"
            />
            <button type="button" onClick={() => draft.trim() && addTags(draft)} className="btn" disabled={!draft.trim()}>
              <Icon name="plus" />
              Adicionar
            </button>
          </div>
          {tagNotice && <p className="field-hint text-warn">{tagNotice}</p>}
          {tags.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Palavras-chave">
              {tags.map((tag) => (
                <li key={tag} className="tag gap-1 pr-1 text-fg">
                  {tag}
                  <button
                    type="button"
                    onClick={() => {
                      setTags(tags.filter((t) => t !== tag));
                      setTagNotice(null);
                    }}
                    className="grid size-4 place-items-center rounded text-fg-3 hover:bg-white/10 hover:text-fg"
                    aria-label={`Remover ${tag}`}
                  >
                    <Icon name="x" className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="field-hint">{story ? "Sem palavra: vale para qualquer resposta ao story." : "Nenhuma palavra ainda."}</p>
          )}
        </Step>

        <Step
          n={step(3)}
          title={gate ? "O link (para quem segue)" : "O direct"}
          hint={
            gate
              ? "Sai para quem já segue, ou assim que a pessoa seguir. Use {{username}} e {{link}}."
              : "Use {{username}} para o @ da pessoa e {{link}} onde o link deve aparecer."
          }
        >
          <label className="field-label" htmlFor="dmText">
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
          <p className="mt-1.5 text-right text-[12px] text-fg-3">{dmText.length}/1000</p>
          <p className="field-label mt-2">Botões de link</p>
          <ButtonsEditor prefix="button" rows={buttons} onChange={setButtons} />
          <p className="field-hint">Até 3 botões. Cada um abre o seu link (e-book, WhatsApp, site…).</p>
        </Step>

        {gate && (
          <Step
            n={step(4)}
            title="O portão (para quem ainda não segue)"
            hint="Essas mensagens vão com o botão “Já segui”. Quando a pessoa toca, o Aut Space confere se ela segue: segue → recebe o link; não segue → recebe o lembrete com o botão de novo."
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
              Quando a pessoa toca em “Já segui”, o Aut Space confere na hora e continua conferindo por 15 minutos: assim
              que ela seguir, o link vai sozinho. Se ela seguir só mais tarde, é tocar no botão de novo.
            </p>
          </Step>
        )}

        <Step
          n={step(gate ? 5 : 4)}
          title="Mensagem seguinte (opcional)"
          hint={
            gate
              ? "Chega logo depois do link. Ex.: “Quer uma análise?” com o botão do WhatsApp."
              : "Chega quando a pessoa toca no botão de resposta abaixo do link (regra da Meta: a 2ª mensagem precisa de uma resposta dela)."
          }
        >
          <label className="flex items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              name="followupEnabled"
              checked={followOn}
              onChange={(e) => setFollowOn(e.target.checked)}
              className="size-4 accent-white"
            />
            Mandar uma mensagem depois do link
          </label>
          {followOn && (
            <div className="mt-4 grid gap-4">
              {!gate && (
                <div>
                  <label className="field-label" htmlFor="followupLabel">
                    Botão de resposta abaixo do link
                  </label>
                  <input
                    id="followupLabel"
                    name="followupLabel"
                    value={followupLabel}
                    onChange={(e) => setFollowupLabel(e.target.value)}
                    maxLength={20}
                    className="input"
                  />
                  <p className="field-hint">Até 20 caracteres. Ao tocar, chega a mensagem seguinte.</p>
                </div>
              )}
              <div>
                <label className="field-label" htmlFor="followupText">
                  Mensagem
                </label>
                <textarea
                  id="followupText"
                  name="followupText"
                  value={followupText}
                  onChange={(e) => setFollowupText(e.target.value)}
                  rows={3}
                  maxLength={640}
                  className="input min-h-[84px] leading-relaxed"
                />
              </div>
              <div>
                <p className="field-label">Botões de link</p>
                <ButtonsEditor prefix="followupButton" rows={followupButtons} onChange={setFollowupButtons} />
              </div>
            </div>
          )}
        </Step>

        {!story && (
        <Step n={gate ? 6 : 5} title="Resposta pública" hint="Aparece embaixo do comentário, para todo mundo ver que funciona.">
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
        )}

        <Step n={story ? 4 : gate ? 7 : 6} title="Nome do fluxo" hint="Só para você achar depois.">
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
            <Icon name={edit ? "check" : "bolt"} />
            {edit ? (pending ? "Salvando…" : "Salvar alterações") : pending ? "Ativando…" : "Ativar fluxo"}
          </button>
          <span className="text-sm text-fg-3">{edit ? "As mudanças valem a partir da próxima rodada." : story ? "Vale para respostas a story feitas a partir de agora." : "Vale para comentários feitos a partir de agora."}</span>
        </div>
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start" aria-label="Prévia">
        <p className="section-title">Prévia ao vivo</p>
        <div className="card mt-3 overflow-hidden">
          <div className="border-b border-line p-4">
            <p className="text-[12px] font-medium text-fg-3">{story ? "Resposta ao seu story" : "Comentário no post"}</p>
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
            <p className={`mt-3 inline-flex items-center gap-1.5 text-[12px] ${matched ? "text-ok" : "text-fg-3"}`}>
              <Icon name={matched ? "check" : "x"} className="size-3" />
              {matched ? (matched === "qualquer resposta" ? "vale para qualquer resposta" : `bateu com “${matched}”`) : "não bate com nenhuma palavra"}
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
              <p className="text-[12px] font-medium text-fg-3">Direct para @{EXAMPLE_USER}</p>
              {gate && (
                <div className="flex rounded-lg border border-line p-0.5 text-[12px]" role="group" aria-label="Simular">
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
                <p className="text-right text-[12px] text-fg-3">ela toca em “Já segui” sem seguir…</p>
                <Bubble>{renderTemplate(nudgeText, vars) || "…"}</Bubble>
                <QuickReply />
                <p className="text-right text-[12px] text-ok">…segue e toca de novo → recebe o link</p>
              </div>
            ) : matched ? (
              <>
              <div className="mt-3 max-w-[92%] rounded-2xl rounded-bl-md bg-panel-2 px-3.5 py-2.5 text-sm whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
                {dmPreview || "…"}
                {linkButtons.length > 0 && (
                  <span className="mt-2 grid gap-1 border-t border-line pt-2">
                    {linkButtons.map((b, i) => (
                      <span key={i} className="rounded-lg bg-white/[0.06] py-1.5 text-center text-[13px] font-medium text-info">
                        {b.label || "Abrir o link"}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              {followOn && (
                <div className="mt-2 grid gap-2">
                  {!gate && (
                    <span className="ml-1 inline-flex w-fit items-center rounded-full border border-info/40 px-3 py-1.5 text-[13px] text-info">
                      {followupLabel || "Quero mais"}
                    </span>
                  )}
                  <Bubble>
                    {renderTemplate(followupText, vars) || "…"}
                    {followupButtons.filter((b) => b.url.trim()).length > 0 && (
                      <span className="mt-2 grid gap-1 border-t border-line pt-2">
                        {followupButtons
                          .filter((b) => b.url.trim())
                          .map((b, i) => (
                            <span key={i} className="rounded-lg bg-white/[0.06] py-1.5 text-center text-[13px] font-medium text-info">
                              {b.label || "Abrir"}
                            </span>
                          ))}
                      </span>
                    )}
                  </Bubble>
                </div>
              )}
              </>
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
    <section className="card p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="grid size-6 flex-none place-items-center rounded-full bg-panel-2 text-[12px] font-semibold text-fg-2">{n}</span>
        <div>
          <h2 className="section-title">{title}</h2>
          {hint && <p className="mt-0.5 text-[13px] text-fg-3">{hint}</p>}
        </div>
      </div>
      {children}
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

type ButtonRow = { label: string; url: string };

/** Lista de até 3 botões de link (nome + endereço). */
function ButtonsEditor({ prefix, rows, onChange }: { prefix: string; rows: ButtonRow[]; onChange: (rows: ButtonRow[]) => void }) {
  const update = (i: number, field: keyof ButtonRow, value: string) =>
    onChange(rows.map((row, j) => (j === i ? { ...row, [field]: value } : row)));
  return (
    <div className="grid gap-2">
      {rows.map((row, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
          <input
            name={`${prefix}-label-${i}`}
            value={row.label}
            onChange={(e) => update(i, "label", e.target.value)}
            maxLength={20}
            placeholder="Nome do botão"
            aria-label={`Nome do botão ${i + 1}`}
            className="input"
          />
          <input
            name={`${prefix}-url-${i}`}
            type="url"
            value={row.url}
            onChange={(e) => update(i, "url", e.target.value)}
            placeholder="https://"
            aria-label={`Link do botão ${i + 1}`}
            className="input"
          />
          <button
            type="button"
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
            className="btn btn-ghost"
            aria-label={`Remover botão ${i + 1}`}
          >
            <Icon name="trash" />
          </button>
        </div>
      ))}
      {rows.length < 3 && (
        <button type="button" onClick={() => onChange([...rows, { label: "", url: "" }])} className="btn btn-sm w-fit">
          <Icon name="plus" />
          Adicionar botão
        </button>
      )}
    </div>
  );
}
