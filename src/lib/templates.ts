import type { IconName } from "@/components/icons";

/*
  Modelos de gatilho. Cada modelo preenche o formulário com um ponto de partida.
  Os marcados como "em breve" precisam conversar com a pessoa no direct. As mensagens já chegam na hora
  (webhook.ts); falta o motor saber conduzir essa conversa.
*/

export type TemplateId =
  | "link"
  | "nudge"
  | "follow_gate"
  | "gift_followers"
  | "email_capture"
  | "dm_keyword"
  | "story_reply"
  | "custom";

export type TemplateGoal = "Gerar tráfego" | "Ganhar seguidores" | "Montar sua lista" | "Engajar o público";
export type TemplateTrigger = "Comentário" | "Direct" | "Story";

export type Template = {
  id: TemplateId;
  title: string;
  description: string;
  goal: TemplateGoal;
  trigger: TemplateTrigger;
  icon: IconName;
  popular?: boolean;
  /** Funciona hoje? Se não, explica o que falta. */
  available: boolean;
  blockedReason?: string;
  /** Portão de seguidor: o link só sai para quem segue a conta. */
  gate?: boolean;
  /** Gatilho é a resposta a um story (não tem post nem resposta pública). */
  story?: boolean;
  /** Não aparece na grade (ex.: "Começar do zero"). */
  hidden?: boolean;
  defaults?: {
    name: string;
    keywords: string;
    dmText: string;
    publicReply: string;
    /** Portão: direct para quem ainda não segue (vai com o botão "Já segui"). */
    gateText?: string;
    /** Portão: lembrete quando a pessoa toca no botão e ainda não segue. */
    nudgeText?: string;
  };
};

const NEEDS_REPLIES = "Em breve: precisa ler a resposta da pessoa no direct.";

export const TEMPLATES: Template[] = [
  {
    id: "link",
    title: "Mandar um link",
    description: "Comentou a palavra, recebe o seu link no direct na hora. O jeito mais rápido de levar gente para fora do Instagram.",
    goal: "Gerar tráfego",
    trigger: "Comentário",
    icon: "send",
    popular: true,
    available: true,
    defaults: {
      name: "Link no direct",
      keywords: "LINK, QUERO",
      dmText: "Oi {{username}}! Aqui está o link que você pediu 👇\n{{link}}",
      publicReply: "Te mandei no direct, @{{username}}! 📩",
    },
  },
  {
    id: "nudge",
    title: "Link + convite para seguir",
    description: "Entrega o link e, na mesma mensagem, faz um convite simpático para a pessoa seguir a conta.",
    goal: "Ganhar seguidores",
    trigger: "Comentário",
    icon: "user",
    popular: true,
    available: true,
    defaults: {
      name: "Link com convite para seguir",
      keywords: "QUERO",
      dmText:
        "Oi {{username}}! Aqui está 👇\n{{link}}\n\nSe curtir o conteúdo, me segue aqui pra não perder os próximos 💜",
      publicReply: "Enviado no direct, @{{username}}!",
    },
  },
  {
    id: "follow_gate",
    title: "Link só para seguidores",
    description:
      "Comentou e já segue: recebe o link. Não segue: recebe “me segue para liberar” com o botão “Já segui”. Assim que seguir e tocar, o link é liberado.",
    goal: "Ganhar seguidores",
    trigger: "Comentário",
    icon: "lock",
    popular: true,
    available: true,
    gate: true,
    defaults: {
      name: "Link só para seguidores",
      keywords: "QUERO, LINK",
      dmText: "Prontinho, {{username}}! Obrigado por me seguir 💜 Aqui está o link 👇\n{{link}}",
      publicReply: "Te chamei no direct, @{{username}}! 📩",
      gateText:
        "Oi {{username}}! Esse link é exclusivo para quem me segue 💜\n\nMe segue no perfil e depois toca em “Já segui ✅” aqui embaixo que eu libero na hora.",
      nudgeText:
        "Ainda não apareceu que você me segue 👀\n\nMe segue no perfil e toca em “Já segui ✅” de novo. Assim que seguir, o link chega aqui sozinho.",
    },
  },
  {
    id: "gift_followers",
    title: "Brinde para seguidores",
    description:
      "Ofereça um guia, e-book ou cupom só para quem segue. Quem não segue recebe o convite com o botão “Já segui” e ganha o brinde assim que seguir.",
    goal: "Ganhar seguidores",
    trigger: "Comentário",
    icon: "bolt",
    available: true,
    gate: true,
    defaults: {
      name: "Brinde para seguidores",
      keywords: "EBOOK, BRINDE",
      dmText: "Aqui está o seu presente, {{username}} 🎁 Obrigado por me seguir!\n{{link}}",
      publicReply: "Seu presente está no direct, @{{username}}! 🎁",
      gateText:
        "Oi {{username}}! O presente é para quem me segue 🎁\n\nMe segue no perfil e toca em “Já segui ✅” que eu te mando na hora.",
      nudgeText:
        "Quase lá! Ainda não apareceu que você me segue 👀 Me segue no perfil e toca em “Já segui ✅” de novo para receber o presente.",
    },
  },
  {
    id: "email_capture",
    title: "E-mail em troca do link",
    description: "Comentou, o direct pede o e-mail. A pessoa responde e recebe o link, e o e-mail entra na sua lista de contatos.",
    goal: "Montar sua lista",
    trigger: "Comentário",
    icon: "bubble",
    available: false,
    blockedReason: NEEDS_REPLIES,
  },
  {
    id: "dm_keyword",
    title: "Palavra-chave no direct",
    description: "Alguém manda a palavra no direct e recebe a resposta na hora. Perfeito para divulgar nos stories.",
    goal: "Engajar o público",
    trigger: "Direct",
    icon: "bubble",
    available: false,
    blockedReason: NEEDS_REPLIES,
  },
  {
    id: "story_reply",
    title: "Resposta a story",
    description:
      "Quem responde o seu story recebe o link no direct. Pode valer para qualquer resposta ou só para quem mandar a palavra-chave.",
    goal: "Engajar o público",
    trigger: "Story",
    icon: "cal",
    available: true,
    story: true,
    defaults: {
      name: "Resposta a story",
      keywords: "",
      dmText: "Oi {{username}}! Que bom que você respondeu 💜 Aqui está o link 👇\n{{link}}",
      publicReply: "",
    },
  },
];

TEMPLATES.push({
  id: "custom",
  title: "Fluxo do zero",
  description: "Você escreve tudo: palavras, direct e resposta pública.",
  goal: "Engajar o público",
  trigger: "Comentário",
  icon: "plus",
  available: true,
  hidden: true,
  defaults: { name: "Novo fluxo", keywords: "", dmText: "", publicReply: "" },
});

/** Fluxos de story não têm post: este valor ocupa o lugar do ID do post. */
export const STORY_MEDIA_ID = "story";

export const getTemplate = (id: string | undefined | null) => TEMPLATES.find((t) => t.id === id) ?? null;
