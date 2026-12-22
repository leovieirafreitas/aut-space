import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { currentAccount } from "@/lib/accounts";
import { requireSession } from "@/lib/auth";
import { r2Enabled } from "@/lib/r2";
import { PostForm } from "./post-form";

export const metadata: Metadata = { title: "Novo post" };

export default function NewPostPage() {
  return (
    <>
      <PageHeader
        title="Novo post"
        description="Escolha o arquivo do computador, escreva a legenda e marque a hora. O horário é o do seu relógio."
        back={{ href: "/agenda", label: "Agenda" }}
      />
      <Suspense fallback={<div className="card h-[420px] max-w-[760px] animate-pulse" />}>
        <Guarded />
      </Suspense>
    </>
  );
}

async function Guarded() {
  await requireSession();
  const account = await currentAccount();
  if (!account || account.status === "expired") {
    return (
      <Notice tone="warn" icon="alert">
        {account ? `O acesso de @${account.username} venceu: reconecte a conta antes de postar.` : "Conecte uma conta do Instagram antes de postar."}{" "}
        <Link href="/contas">Ir para Contas</Link>
      </Notice>
    );
  }
  return <PostForm key={account.id} account={{ id: account.id, username: account.username }} largeUploads={r2Enabled()} />;
}
