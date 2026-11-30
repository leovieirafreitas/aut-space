import { Suspense } from "react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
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
  return <PostForm largeUploads={r2Enabled()} />;
}
