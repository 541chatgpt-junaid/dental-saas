import { after, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { cronDenied } from "@/lib/cronAuth";
import { clinicsDueForBackup, runBackup } from "@/lib/backup";

// Called on a schedule (see CRON_SECRET). Takes an automatic snapshot of each clinic that has none in
// the last 20 hours, a few clinics per call; the next call carries on. Safe to call as often as you like.
//
// It ANSWERS AT ONCE and does the snapshots after the response is sent. A scheduler such as cron-job.org
// gives up on a request after 30 seconds, and several clinics can take longer than that, so waiting for
// the work would make the job look failed (and a scheduler may switch a failing job off).
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PER_CALL = 5;     // clinics started per call
const AT_ONCE = 3;      // snapshots running at the same time

async function handle(request: Request) {
  const denied = cronDenied(request);
  if (denied) return denied;
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  const due = await clinicsDueForBackup(db, 1000);
  const batch = due.slice(0, PER_CALL);

  after(async () => {
    for (let i = 0; i < batch.length; i += AT_ONCE) {
      await Promise.all(batch.slice(i, i + AT_ONCE).map(async id => {
        try { await runBackup(db, id, "auto", null); }
        catch (e) { console.error("Automatic backup failed:", e instanceof Error ? e.message : e); }
      }));
    }
  });

  return NextResponse.json({ success: true, started: batch.length, waiting: Math.max(0, due.length - batch.length) });
}

export const GET = handle;
export const POST = handle;
