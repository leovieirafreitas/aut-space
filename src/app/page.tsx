import { Suspense } from "react";
import Link from "next/link";
import { Brand } from "@/components/brand";
import { LegalFooterLinks } from "@/components/legal-page";
import { Icon, type IconName } from "@/components/icons";
import { getSession } from "@/lib/session";

const LOGIN_ERRORS: Record<string, string> = {
  negado: "Você cancelou o login no Instagram. Tente de novo quando quiser.",
  meta: "A Meta recusou o login. Confira se a conta é profissional e se você tem uma função no app (admin ou testador).",
  estado: "O login expirou ou começou em outra aba. Comece de novo por aqui.",
  codigo: "A Meta não devolveu o código de acesso. Tente de novo.",
  troca:
    "Não deu para trocar o código pelo token. Confira o App ID, a chave secreta, o ID da configuração e a URL de retorno no painel da Meta.",
  sem_conta: "Nenhuma conta do Instagram foi compartilhada no login. Entre de novo e marque as contas.",
  nao_permitida: "Nenhuma das contas escolhidas está na lista de contas que podem entrar (ALLOWED_IG_USERNAMES).",
  banco: "O Instagram deixou entrar, mas a conta não foi salva no Supabase. A migration já rodou?",
  config: "Falta configurar o app. Preencha o .env.local seguindo o README.",
};

const PILLARS: { icon: IconName; label: string }[] = [
  { icon: "bubble", label: "Comentário vira direct" },
  { icon: "cal", label: "Posts agendados" },
  { icon: "chart", label: "Dados que mostram o que funciona" },
  { icon: "user", label: "Contatos" },
];

const STEPS = [
  {
    n: "01",
    title: "Você entra com o Instagram",
    body: "Na tela oficial da Meta, e escolhe quais contas compartilhar. A senha fica com a Meta; o Aut Space nunca vê.",
  },
  {
    n: "02",
    title: "Guardamos o token da empresa",
    body: "Um token de sistema do seu portfólio, criptografado (AES-256) no nosso banco no Supabase. Só o servidor abre.",
  },
  {
    n: "03",
    title: "Conferimos todo dia",
    body: "Um cron diário confere o token na Meta e atualiza seguidores e posts. Se algo mudar, o painel avisa.",
  },
];

export default function Home(props: PageProps<"/">) {
  return (
    <>
      <header className="border-b border-line">
        <div className="wrap flex h-[58px] items-center gap-6">
          <Brand />
          <span className="pill ml-auto">Fase 0 · conexão</span>
        </div>
      </header>

      <main className="glow flex-1 overflow-hidden">
        <section className="wrap grid items-center gap-10 pt-16 pb-14 md:grid-cols-[minmax(0,1.2fr)_minmax(0,.8fr)] md:pt-24">
          <div>
            <Suspense>
              <LoginError searchParams={props.searchParams} />
            </Suspense>

            <span className="badge">
              <i className="dot" />
              API oficial do Instagram · sem intermediário
            </span>

            <h1 className="grad mt-6 text-[clamp(52px,8.4vw,100px)] leading-[0.94] tracking-[-0.018em]">
              Instagram em <em>piloto automático.</em>
            </h1>

            <p className="mt-5 max-w-[56ch] text-[17px] text-fg-2">
              Comentou a palavra, recebe o direct. Posts que saem na hora certa. Números que mostram o que
              funciona. Tudo falando direto com a Meta.
            </p>

            <Suspense fallback={<LoggedOutActions />}>
              <Actions />
            </Suspense>

            <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-[13px] font-medium text-fg-2">
              {PILLARS.map((p) => (
                <li key={p.label} className="inline-flex items-center gap-2">
                  <Icon name={p.icon} className="size-4 text-fg" />
                  {p.label}
                </li>
              ))}
            </ul>
          </div>

          <Cube />
        </section>

        <section className="wrap border-t border-line py-14">
          <p className="eyebrow">Como a conexão funciona</p>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {STEPS.map((step) => (
              <li key={step.n} className="card p-5">
                <span className="font-mono text-[11px] tracking-[0.1em] text-fg-3">{step.n}</span>
                <h3 className="mt-2 text-[17px] font-medium tracking-[-0.01em]">{step.title}</h3>
                <p className="mt-1.5 text-sm text-fg-2">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-6 text-[13px] text-fg-3">
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <span>Aut Space · Fase 0</span>
            <span>Só contas profissionais (Business ou Creator) e públicas.</span>
          </div>
          <LegalFooterLinks />
        </div>
      </footer>
    </>
  );
}

async function LoginError({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { erro } = await searchParams;
  const message = typeof erro === "string" ? LOGIN_ERRORS[erro] : undefined;
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mb-6 flex max-w-[60ch] items-start gap-3 rounded-xl border border-err/30 bg-err/5 px-4 py-3 text-sm text-fg"
    >
      <Icon name="alert" className="mt-0.5 size-4 text-err" />
      <span>{message}</span>
    </div>
  );
}

async function Actions() {
  const session = await getSession();
  if (!session) return <LoggedOutActions />;
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2.5">
      <Link href="/contas" className="btn btn-solid">
        Abrir o painel
        <Icon name="arrow" />
      </Link>
      <span className="text-sm text-fg-3">Você está como @{session.username}</span>
    </div>
  );
}

function LoggedOutActions() {
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2.5">
      <a href="/api/auth/instagram" className="btn btn-solid">
        <Icon name="instagram" />
        Entrar com Instagram
      </a>
      <span className="inline-flex items-center gap-1.5 text-sm text-fg-3">
        <Icon name="lock" className="size-3.5" />
        Login oficial da Meta
      </span>
    </div>
  );
}

const FACES: { cls: string; icon: IconName; label: string }[] = [
  { cls: "f1", icon: "bubble", label: "Comentário" },
  { cls: "f2", icon: "send", label: "Direct" },
  { cls: "f3", icon: "cal", label: "Agenda" },
  { cls: "f4", icon: "chart", label: "Dados" },
  { cls: "f5", icon: "bolt", label: "Gatilho" },
  { cls: "f6", icon: "user", label: "Contatos" },
];

function Cube() {
  return (
    <div className="stage max-md:order-first max-md:h-[240px]" aria-hidden="true">
      <div className="cube">
        {FACES.map((face) => (
          <div key={face.cls} className={`face ${face.cls}`}>
            <Icon name={face.icon} />
            {face.label}
          </div>
        ))}
      </div>
    </div>
  );
}
