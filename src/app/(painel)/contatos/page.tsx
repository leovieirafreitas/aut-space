import { Suspense } from "react";
import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { requireSession } from "@/lib/session";
import { listContacts } from "@/lib/automations";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Contatos" };

export default function ContactsPage() {
  return (
    <main className="wrap flex-1 py-12 md:py-16">
      <p className="eyebrow">Fase 1 · contatos</p>
      <h1 className="grad mt-3 text-[clamp(40px,5.4vw,60px)] leading-none tracking-[-0.012em]">
        Quem <em>levantou a mão.</em>
      </h1>
      <p className="mt-4 max-w-[60ch] text-fg-2">
        Toda pessoa que comentou uma palavra-chave entra aqui, com o histórico de interações e de directs recebidos.
      </p>
      <Suspense fallback={<div className="card mt-10 h-[300px] animate-pulse bg-white/[0.02]" />}>
        <ContactList />
      </Suspense>
    </main>
  );
}

async function ContactList() {
  await requireSession();
  const contacts = await listContacts();

  if (contacts.length === 0) {
    return (
      <div className="card mt-10 grid place-items-center gap-3 px-6 py-16 text-center">
        <Icon name="user" className="size-8 text-fg-3" />
        <p className="text-fg">Nenhum contato ainda.</p>
        <p className="max-w-[44ch] text-sm text-fg-3">Assim que alguém comentar a palavra de um gatilho, aparece aqui.</p>
      </div>
    );
  }

  return (
    <div className="card mt-10 overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-sm">
        <thead>
          <tr className="border-b border-line font-mono text-[10.5px] tracking-[0.1em] text-fg-3 uppercase">
            <th className="px-5 py-3 font-medium">Pessoa</th>
            <th className="px-5 py-3 font-medium">Último comentário</th>
            <th className="px-5 py-3 font-medium">Interações</th>
            <th className="px-5 py-3 font-medium">Directs</th>
            <th className="px-5 py-3 font-medium">Última vez</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {contacts.map((c) => (
            <tr key={c.id}>
              <td className="px-5 py-3.5">
                <a
                  href={c.username ? `https://instagram.com/${c.username}` : undefined}
                  target="_blank"
                  rel="noopener"
                  className="font-medium no-underline hover:underline"
                >
                  @{c.username ?? "desconhecido"}
                </a>
                <p className="font-mono text-[11px] text-fg-3">
                  em @{c.accountUsername} · desde {formatDateTime(c.firstSeenAt)}
                </p>
              </td>
              <td className="max-w-[320px] px-5 py-3.5">
                <p className="truncate text-fg-2">{c.lastCommentText ?? "—"}</p>
                {c.lastAutomationName && <p className="truncate font-mono text-[11px] text-fg-3">{c.lastAutomationName}</p>}
              </td>
              <td className="px-5 py-3.5 tabular-nums">{c.interactions}</td>
              <td className="px-5 py-3.5 tabular-nums">{c.dmSentCount}</td>
              <td className="px-5 py-3.5 whitespace-nowrap text-fg-2">{formatDateTime(c.lastSeenAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
