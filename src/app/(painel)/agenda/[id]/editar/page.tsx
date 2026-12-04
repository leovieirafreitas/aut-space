import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getScheduledPost } from "@/lib/agenda";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { EditForm } from "./edit-form";
import { currentOwner } from "@/lib/owner";

export const metadata: Metadata = { title: "Editar post" };

export default function EditPostPage(props: PageProps<"/agenda/[id]/editar">) {
  return (
    <>
      <PageHeader
        title="Editar post"
        description="Mude a legenda, a capa ou o horário de um post que ainda não saiu."
        back={{ href: "/agenda", label: "Agenda" }}
      />
      <Suspense fallback={<div className="card h-[420px] max-w-[760px] animate-pulse" />}>
        <Content params={props.params} />
      </Suspense>
    </>
  );
}

async function Content({ params }: { params: PageProps<"/agenda/[id]/editar">["params"] }) {
  await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: account } = await db()
    .from("accounts")
    .select("id")
    .eq("owner", await currentOwner())
    .neq("status", "expired")
    .order("connected_at", { ascending: true })
    .limit(1)
    .maybeSingle<{ id: string }>();
  const post = account ? await getScheduledPost(account.id, id) : null;
  if (!post) notFound();
  if (post.status !== "scheduled") redirect("/agenda?erro=editar");
  const first = post.media[0];
  return (
    <EditForm
      id={post.id}
      isReel={post.kind === "REELS"}
      canEditContent={Boolean(first?.url)}
      caption={post.caption ?? ""}
      scheduledAt={post.scheduledAt}
      coverUrl={first?.cover ?? null}
    />
  );
}
