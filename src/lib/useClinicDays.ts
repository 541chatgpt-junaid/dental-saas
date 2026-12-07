"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase";
import { useClinic } from "@/lib/ClinicContext";
import { dayKeys, opensOn } from "@/lib/weekdays";

/**
 * The clinic's opening days (Settings → Online Booking → working days), so screens can mark the days
 * the clinic is closed as "Off". A clinic that has not set its working days has no off days.
 */
export function useClinicDays() {
  const { clinicId } = useClinic();
  const [list, setList] = useState<string | null>(null);

  useEffect(() => {
    if (!clinicId) return;
    createClient().from("booking_settings").select("working_days").eq("clinic_id", clinicId).maybeSingle()
      .then(({ data }) => setList(data?.working_days ? String(data.working_days) : null));
  }, [clinicId]);

  /** True when the clinic is closed on this YYYY-MM-DD */
  const isOff = useCallback((iso: string) => {
    if (!dayKeys(list).length) return false;
    const weekday = new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { weekday: "long" });
    return !opensOn(list, weekday);
  }, [list]);

  return { isOff };
}
