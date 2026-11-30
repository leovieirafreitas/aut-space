"use server";

import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { cancelScheduledPost } from "@/lib/agenda";

export async function cancelPostAction(formData: FormData) {
  await requireSession();
  const ok = await cancelScheduledPost(String(formData.get("id") ?? ""));
  redirect(`/agenda?${ok ? "cancelado=1" : "erro=cancelar"}`);
}
