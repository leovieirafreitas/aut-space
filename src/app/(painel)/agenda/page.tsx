import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Agenda" };

export default function SchedulePage() {
  return (
    <>
      <PageHeader title="Agenda" description="Fotos, carrosséis e Reels publicados sozinhos na hora marcada." />
      <div className="card grid place-items-center gap-2 px-6 py-14 text-center">
        <Icon name="cal" className="size-7 text-fg-3" />
        <p className="font-medium">Em construção</p>
        <p className="max-w-[46ch] text-[13.5px] text-fg-3">O publicador já está pronto por trás; a tela de criar e o calendário chegam em seguida.</p>
      </div>
    </>
  );
}
