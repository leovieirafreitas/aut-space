import type { ReactNode } from "react";
import { Icon, type IconName } from "./icons";

const TONES = {
  ok: "border-ok/25 bg-ok/5 [&>svg]:text-ok",
  err: "border-err/30 bg-err/5 [&>svg]:text-err",
  warn: "border-warn/25 bg-warn/5 [&>svg]:text-warn",
  info: "border-info/25 bg-info/5 [&>svg]:text-info",
} as const;

export function Notice({
  tone,
  icon,
  className = "",
  children,
}: {
  tone: keyof typeof TONES;
  icon: IconName;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "err" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${TONES[tone]} ${className}`}
    >
      <Icon name={icon} className="mt-0.5 size-4" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

/** Aviso fixo do modo de teste da Meta, mostrado nas telas de gatilhos. */
export function TestModeNotice({ className = "" }: { className?: string }) {
  return (
    <Notice tone="warn" icon="alert" className={className}>
      <strong className="font-medium text-fg">Modo de teste da Meta.</strong> Até a aprovação do app (etapa 2), a Meta só
      entrega o direct automático para contas com função no app, como os testadores do Instagram. Para testar, comente
      de uma conta testadora.
    </Notice>
  );
}
