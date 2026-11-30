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
  { icon: "instagram", label: "API oficial do Instagram" },
  { icon: "bubble", label: "Comentário vira direct" },
  { icon: "cal", label: "Posts agendados" },
  { icon: "chart", label: "Dados que mostram o que funciona" },
];

const STEPS = [
  {
    title: "Você entra com o Instagram",
    body: "Na tela oficial da Meta, escolhendo quais contas compartilhar. A senha fica com a Meta; o Aut Space nunca vê.",
  },
  {
    title: "O token fica criptografado",
    body: "Um token de sistema do seu portfólio, guardado com AES-256 no banco. Só o servidor abre.",
  },
  {
    title: "Conferimos todo dia",
    body: "Um cron diário confere o token na Meta e atualiza seguidores e posts. Se algo mudar, o painel avisa.",
  },
];

export default function Home(props: PageProps<"/">) {
  return (
    <>
      <header className="border-b border-line">
        <div className="wrap flex h-14 items-center gap-6">
          <Brand />
        </div>
      </header>

      <main className="flex-1">
        <section className="wrap pt-16 pb-14 md:pt-24">
          <Suspense>
            <LoginError searchParams={props.searchParams} />
          </Suspense>

          <h1 className="max-w-[18ch] text-[clamp(36px,5.6vw,56px)] leading-[1.05] font-semibold tracking-[-0.03em]">
            Automação do{" "}
            <span className="bg-[linear-gradient(90deg,var(--ig-1),var(--ig-2)_45%,var(--ig-3))] bg-clip-text text-transparent">
              Instagram
            </span>
            , direto na API oficial.
          </h1>

          <p className="mt-5 max-w-[58ch] text-[17px] text-fg-2">
            Comentou a palavra, recebe o direct. Posts que saem na hora certa. Números que mostram o que funciona.
          </p>

          <Suspense fallback={<LoggedOutActions />}>
            <Actions />
          </Suspense>

          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-[13.5px] text-fg-2">
            {PILLARS.map((p) => (
              <li key={p.label} className="inline-flex items-center gap-2">
                <Icon name={p.icon} className="size-4 text-fg" />
                {p.label}
              </li>
            ))}
          </ul>
        </section>

        <section className="wrap border-t border-line py-14">
          <h2 className="section-title">Como a conexão funciona</h2>
          <ol className="mt-5 grid gap-3 md:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step.title} className="card p-5">
                <span className="text-[12.5px] text-fg-3">Passo {i + 1}</span>
                <h3 className="mt-1.5 text-[15px]">{step.title}</h3>
                <p className="mt-1.5 text-[13.5px] text-fg-2">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-6 text-[13px] text-fg-3">
          <span>Só contas profissionais (Business ou Creator) e públicas.</span>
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
      className="mb-6 flex max-w-[60ch] items-start gap-3 rounded-lg border border-err/30 bg-err/5 px-4 py-3 text-sm text-fg"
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
      <Link href="/fluxos" className="btn btn-solid">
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
