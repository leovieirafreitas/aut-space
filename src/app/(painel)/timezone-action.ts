"use server";

import { requireSession } from "@/lib/auth";
import { isValidTimeZone, saveAccountTimeZone } from "@/lib/timezone";

export async function saveTimeZoneAction(tz: string): Promise<boolean> {
  await requireSession();
  if (typeof tz !== "string" || !isValidTimeZone(tz)) return false;
  await saveAccountTimeZone(tz);
  return true;
}
