import { Suspense } from "react";
import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { currentAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { applyAccountTimeZone } from "@/lib/timezone";
import { listContacts } from "@/lib/automations";
import { formatDateTime } from "@/lib/format";

export const metadata: Metadata = { title: "Contatos" };

export default function ContactsPage() {
  return (
    <>
      <PageHeader
        title="Contatos"
        description="Toda pessoa que comentou uma palavra-chave entra aqui, com as interações e os directs recebidos."
      />
      <Suspense fallback={<div className="card h-[300px] animate-pulse" />}>
        <ContactList />
      </Suspense>
    </>
  );
}

async function ContactList() {
  await requireSession();
  await applyAccountTimeZone();
  const account = await currentAccount();
  const contacts = account ? await listContacts([account.id]) : [];

  if (contacts.length === 0) {
    return (
      <div className="card grid place-items-center gap-3 px-6 py-16 text-center">
        <Icon name="user" className="size-8 text-fg-3" />
        <p className="text-fg">Nenhum contato ainda.</p>
        <p className="max-w-[44ch] text-sm text-fg-3">Assim que alguém comentar a palavra de um gatilho, aparece aqui.</p>
      </div>
    );
  }

  return (
    <div className="card overflow-x-auto">
      <table className="table min-w-[720px]">
        <thead>
          <tr>
            <th>Pessoa</th>
            <th>Último comentário</th>
            <th>Interações</th>
            <th>Directs</th>
            <th>Última vez</th>
          </tr>
        </thead>
        <tbody>
          {contacts.map((c) => (
            <tr key={c.id}>
              <td>
                <a
                  href={c.username ? `https://instagram.com/${c.username}` : undefined}
                  target="_blank"
                  rel="noopener"
                  className="font-medium no-underline hover:underline"
                >
                  @{c.username ?? "desconhecido"}
                </a>
                <p className="text-[12px] text-fg-3">
                  em @{c.accountUsername} · desde {formatDateTime(c.firstSeenAt)}
                </p>
              </td>
              <td className="max-w-[320px] px-5 py-3.5">
                <p className="truncate text-fg-2">{c.lastCommentText ?? "—"}</p>
                {c.lastAutomationName && <p className="truncate text-[12px] text-fg-3">{c.lastAutomationName}</p>}
              </td>
              <td className="tabular-nums">{c.interactions}</td>
              <td className="tabular-nums">{c.dmSentCount}</td>
              <td className="whitespace-nowrap text-fg-2">{formatDateTime(c.lastSeenAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
