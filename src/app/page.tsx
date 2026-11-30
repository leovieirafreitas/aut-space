import { Suspense } from "react";
import Link from "next/link";
import { Brand } from "@/components/brand";
import { LegalFooterLinks } from "@/components/legal-page";
import { Icon, type IconName } from "@/components/icons";
import { getSession } from "@/lib/session";

const PILLARS: { icon: IconName; label: string }[] = [
  { icon: "instagram", label: "API oficial do Instagram" },
  { icon: "bubble", label: "Comentário vira direct" },
  { icon: "cal", label: "Posts agendados" },
  { icon: "chart", label: "Dados que mostram o que funciona" },
];

const STEPS = [
  {
    title: "Você conecta o Instagram",
    body: "Dentro do painel, pela tela oficial da Meta, escolhendo quais contas compartilhar. A senha do Instagram fica com a Meta.",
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

export default function Home() {
  return (
    <>
      <header className="border-b border-line">
        <div className="wrap flex h-14 items-center gap-6">
          <Brand />
          <Link href="/entrar" className="btn btn-sm ml-auto">
            Entrar
          </Link>
        </div>
      </header>

      <main className="flex-1">
        <section className="wrap pt-16 pb-14 md:pt-24">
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

async function Actions() {
  const session = await getSession();
  if (!session) return <LoggedOutActions />;
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2.5">
      <Link href="/inicio" className="btn btn-solid">
        Abrir o painel
        <Icon name="arrow" />
      </Link>
      <span className="text-sm text-fg-3">Você entrou como {session.email}</span>
    </div>
  );
}

function LoggedOutActions() {
  return (
    <div className="mt-8 flex flex-wrap items-center gap-2.5">
      <Link href="/entrar" className="btn btn-solid">
        Entrar
        <Icon name="arrow" />
      </Link>
    </div>
  );
}
