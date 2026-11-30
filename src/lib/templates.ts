import type { IconName } from "@/components/icons";

/*
  Modelos de gatilho. Cada modelo preenche o formulário com um ponto de partida.
  Os que precisam ler a resposta da pessoa no direct dependem de webhooks,
  que a Meta só libera com o app publicado e com acesso avançado (etapa 2).
*/

export type TemplateId =
  | "link"
  | "nudge"
  | "follow_gate"
  | "gift_followers"
  | "email_capture"
  | "dm_keyword"
  | "story_reply";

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
  defaults?: {
    name: string;
    keywords: string;
    dmText: string;
    publicReply: string;
  };
};

const NEEDS_REPLIES =
  "Precisa ler a resposta da pessoa no direct. Chega com os webhooks, depois da aprovação da Meta (etapa 2).";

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
      "Comentou, recebe um direct pedindo para responder. Quem já segue a conta recebe o link; quem não segue recebe o convite para seguir e tenta de novo.",
    goal: "Ganhar seguidores",
    trigger: "Comentário",
    icon: "lock",
    popular: true,
    available: false,
    blockedReason: NEEDS_REPLIES,
  },
  {
    id: "gift_followers",
    title: "Brinde para seguidores",
    description: "Ofereça um guia, e-book ou cupom só para quem segue a conta. Bom para transformar comentário em seguidor.",
    goal: "Ganhar seguidores",
    trigger: "Comentário",
    icon: "bolt",
    available: false,
    blockedReason: NEEDS_REPLIES,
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
    description: "Quem responde o seu story com a palavra recebe o link no direct.",
    goal: "Engajar o público",
    trigger: "Story",
    icon: "cal",
    available: false,
    blockedReason: NEEDS_REPLIES,
  },
];

export const getTemplate = (id: string | undefined | null) => TEMPLATES.find((t) => t.id === id) ?? null;
