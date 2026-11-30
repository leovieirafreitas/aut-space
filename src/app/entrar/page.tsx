import type { Metadata } from "next";
import { Brand } from "@/components/brand";
import { LegalFooterLinks } from "@/components/legal-page";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <>
      <main className="grid flex-1 place-items-center px-4 py-16">
        <div className="w-full max-w-[380px]">
          <div className="mb-8 flex justify-center">
            <Brand />
          </div>
          <div className="card p-6">
            <h1 className="text-[20px]">Entrar no painel</h1>
            <p className="mt-1 mb-6 text-[13.5px] text-fg-2">Use o e-mail e a senha de acesso do Aut Space.</p>
            <LoginForm />
          </div>
        </div>
      </main>
      <footer className="border-t border-line">
        <div className="wrap flex justify-center py-5 text-[13px] text-fg-3">
          <LegalFooterLinks />
        </div>
      </footer>
    </>
  );
}
