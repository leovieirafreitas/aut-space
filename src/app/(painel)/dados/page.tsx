import type { Metadata } from "next";
import { Icon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Dados" };

export default function DataPage() {
  return (
    <>
      <PageHeader title="Dados" description="Alcance, visualizações, interações e seguidores da conta e de cada post." />
      <div className="card grid place-items-center gap-2 px-6 py-14 text-center">
        <Icon name="chart" className="size-7 text-fg-3" />
        <p className="font-medium">Em construção</p>
        <p className="max-w-[46ch] text-[13.5px] text-fg-3">A coleta diária das métricas e os gráficos chegam em seguida.</p>
      </div>
    </>
  );
}
