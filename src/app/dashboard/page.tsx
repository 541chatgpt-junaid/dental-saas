"use client";
import { useEffect, useState } from "react";
import { doctorName, titleCase } from "@/lib/personName";
import EmptyState from "@/components/EmptyState";
import { CalendarDays, CalendarPlus, ListOrdered, Receipt, ShoppingCart, UserPlus, Users, type LucideIcon } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import { useCurrency } from "@/lib/useCurrency";
import CountUp from "@/components/CountUp";
import Link from "next/link";
import { ArrowUpRight, BellRing, ChevronRight, Globe, PackageX } from "lucide-react";
import { useClinic } from "@/lib/ClinicContext";
import { formatDate } from "@/lib/dateFormat";
import { todayISO } from "@/lib/formSave";
import { effectiveApptStatus } from "@/lib/appointments";
import { useClinicDays } from "@/lib/useClinicDays";
import { billingByPatient, countedPayments, loadLedger, NO_BILLS, sumPaymentsBetween, type PatientBilling } from "@/lib/ledger";

type RecentPatient = {
  id: string;
  name: string;
  doctor_name: string | null;
  treatment: string | null;
  billing: PatientBilling;
};

type TodayPatient = { id: number; name: string; doctor_name: string | null; treatment: string | null; isNew: boolean; visited: boolean };

type TodayAppt = { id: number; patient_name: string | null; doctor_name: string | null; treatment: string | null; time: string | null; date: string; status: string };

const apptBadge = (s: string) =>
  s === "Completed" ? "bg-green-100 text-green-700" : s === "Scheduled" ? "bg-blue-100 text-blue-700" : s === "Requested" ? "bg-gold/20 text-[#8a6d12]" : s === "No-show" ? "bg-orange-100 text-orange-700" : s === "Arrived" ? "bg-teal-100 text-teal-700" : "bg-gray-100 text-gray-600";

/** The last 7 calendar days (today first) as YYYY-MM-DD in the clinic's local time */
const lastSevenDates = () => Array.from({ length: 7 }, (_, i) => new Date(Date.now() - i * 86400000).toLocaleDateString("en-CA"));

type TrendRow = { key: string; label: string; count: number };

/** Local-time [start, end) of a calendar day / month, as ISO strings for a database filter */
const dayBounds = (isoDate: string) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  return [new Date(y, m - 1, d).toISOString(), new Date(y, m - 1, d + 1).toISOString()] as const;
};
const monthBounds = (offset: number) => {
  const n = new Date();
  return [new Date(n.getFullYear(), n.getMonth() - offset, 1), new Date(n.getFullYear(), n.getMonth() - offset + 1, 1)] as const;
};

const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

/** Small line chart of daily collections (oldest to newest) */
function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const w = 300, h = 80, step = w / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => [i * step, h - 8 - (v / max) * (h - 20)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-20" preserveAspectRatio="none" role="img" aria-label="Collections over the last 14 days">
      <path d={`${line} L${w},${h} L0,${h} Z`} fill="rgba(201,168,76,0.15)" />
      <path d={line} fill="none" stroke="#c9a84c" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {last && <circle cx={last[0]} cy={last[1]} r="4" fill="#c9a84c" stroke="#0f1d3d" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

const card = "rounded-2xl border border-brand-200 bg-white shadow-sm";

const QUICK: { label: string; href: string; icon: LucideIcon; permission: string; tint: string }[] = [
  { label: "Add Patient", href: "/dashboard/patients", icon: UserPlus, permission: "Patients", tint: "bg-gold/15 text-[#8a6d12]" },
  { label: "Appointment", href: "/dashboard/appointments", icon: CalendarPlus, permission: "Appointments", tint: "bg-blue-50 text-blue-600" },
  { label: "Walk-in Queue", href: "/dashboard/queue", icon: ListOrdered, permission: "Queue", tint: "bg-emerald-50 text-emerald-600" },
  { label: "Billing", href: "/dashboard/billing", icon: Receipt, permission: "Billing", tint: "bg-rose-50 text-rose-500" },
  { label: "Purchases", href: "/dashboard/purchases", icon: ShoppingCart, permission: "Purchases", tint: "bg-violet-50 text-violet-600" },
];

const badge = (s: string) =>
  s === "Paid" ? "bg-green-100 text-green-700" : s === "Partial" ? "bg-yellow-100 text-yellow-700" : s === "Overdue" ? "bg-red-100 text-red-700" : s === "—" ? "bg-gray-100 text-gray-500" : "bg-orange-100 text-orange-700";

export default function Dashboard() {
  const [userName, setUserName] = useState("");
  const [sampleCount, setSampleCount] = useState(0);
  const [removing, setRemoving] = useState(false);
  const [todayPatients, setTodayPatients] = useState(0);
  const [todayRevenue, setTodayRevenue] = useState(0);
  const [pendingLabs, setPendingLabs] = useState(0);
  const [pendingFees, setPendingFees] = useState(0);
  const [pendingPayments, setPendingPayments] = useState(0);
  const [revenueThisMonth, setRevenueThisMonth] = useState(0);
  const [totalPatients, setTotalPatients] = useState(0);
  const [topTreatment, setTopTreatment] = useState("—");
  const [recallsDue, setRecallsDue] = useState(0);
  const [bookingRequests, setBookingRequests] = useState(0);
  const [stockAlerts, setStockAlerts] = useState({ low: 0, expiring: 0 });
  const [recentPatients, setRecentPatients] = useState<RecentPatient[]>([]);
  const [trendMode, setTrendMode] = useState<"day" | "month">("day");
  const [perMonth, setPerMonth] = useState<TrendRow[]>([]);
  const [revTrend, setRevTrend] = useState<number[]>([]);
  const [allowed, setAllowed] = useState<string[] | null>(null);
  const [todayList, setTodayList] = useState<TodayPatient[]>([]);
  const [todayAppts, setTodayAppts] = useState<TodayAppt[]>([]);
  const [perDay, setPerDay] = useState<TrendRow[]>([]);
  const router = useRouter();
  const { symbol } = useCurrency();
  const { clinicId } = useClinic();
  const { isOff } = useClinicDays();

  const today = new Date().toISOString().split("T")[0];
  // Cancelled bookings are not "appointments today"
  const shownAppts = todayAppts.filter(a => a.status !== "Cancelled");

  // Clinics that loaded sample data in the setup wizard get a way to remove it
  useEffect(() => {
    fetch("/api/onboarding").then(r => r.json()).then(d => setSampleCount(d.sampleCount || 0)).catch(() => {});
  }, []);

  const removeSamples = async () => {
    if (!confirm("Remove the sample patients and appointments? Anything you added to them is removed too. Your own records are not touched.")) return;
    setRemoving(true);
    const res = await fetch("/api/onboarding", { method: "DELETE" }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok || json.error) { setRemoving(false); alert(json.error || "Could not remove the sample data. Please try again."); return; }
    window.location.reload();
  };

  useEffect(() => {
    const fetchData = async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/"); return; }
      // Greeting name: staff row name, else auth metadata, else the email's local part
      const { data: staffRow } = await supabase.from("staff").select("name, role, permissions").eq("user_id", user.id).maybeSingle();
      // Quick actions follow the same rule as the sidebar: owners and admins see everything
      const role = String(staffRow?.role || "").toLowerCase();
      if (staffRow && role !== "admin" && role !== "superadmin") setAllowed(staffRow.permissions ? String(staffRow.permissions).split(",").map((x: string) => x.trim()) : []);
      const meta = (user.user_metadata || {}) as Record<string, unknown>;
      const raw = String(staffRow?.name || meta.full_name || meta.name || (user.email || "").split("@")[0] || "").trim();
      setUserName(titleCase(raw.replace(/[._]+/g, " ")));

      const tomorrow = new Date(`${today}T00:00:00Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);

      // Fetch only the columns and rows each card needs, all in parallel
      const days = lastSevenDates();
      const [total, todayRows, recent, invItems, labs, ledger, dayRows, apptRows, visitRows] = await Promise.all([
        supabase.from("patients").select("id", { count: "exact", head: true }),
        supabase.from("patients").select("id, name, doctor_name, treatment").gte("created_at", today).lt("created_at", tomorrow.toISOString()).limit(300),
        supabase.from("patients").select("id, name, doctor_name, treatment").order("created_at", { ascending: false }).limit(5),
        supabase.from("invoice_items").select("description"),
        supabase.from("labs").select("id", { count: "exact", head: true }).eq("status", "Pending"),
        loadLedger(supabase, { clinicId, select: "id, patient_id, status, subtotal, discount, total, amount_paid, due_date, created_at, notes" }).catch(() => null),
        // Patients registered per day (last 7 days) and per month (last 6): exact counts, not capped by a row limit
        Promise.all(days.map(d => { const [a, b] = dayBounds(d); return supabase.from("patients").select("id", { count: "exact", head: true }).gte("created_at", a).lt("created_at", b); })),
        supabase.from("appointments").select("id, patient_name, doctor_name, treatment, time, date, status").eq("date", todayISO()).order("time", { ascending: true }),
        supabase.from("visits").select("patient_id, patient_name, doctor_name, treatment").eq("visit_date", todayISO()).limit(300),
      ]);

      setPerDay(days.map((date, i) => ({ key: date, label: date === todayISO() ? "Today" : formatDate(date), count: dayRows[i].count ?? 0 })));
      const monthCounts = await Promise.all(Array.from({ length: 6 }, (_, i) => {
        const [a, b] = monthBounds(i);
        return supabase.from("patients").select("id", { count: "exact", head: true }).gte("created_at", a.toISOString()).lt("created_at", b.toISOString())
          .then(r => ({ key: a.toISOString().slice(0, 7), label: a.toLocaleDateString("en-GB", { month: "short", year: "numeric" }), count: r.count ?? 0 }));
      }));
      setPerMonth(monthCounts);
      if (apptRows.data) setTodayAppts(apptRows.data as TodayAppt[]);

      setTotalPatients(total.count ?? 0);
      // Patients today: registered today, or came for a visit today (a returning patient counts once)
      const byId = new Map<number, TodayPatient>();
      (todayRows.data || []).forEach(r => byId.set(Number(r.id), { id: Number(r.id), name: r.name, doctor_name: r.doctor_name, treatment: r.treatment, isNew: true, visited: false }));
      (visitRows.data || []).forEach(v => {
        if (v.patient_id == null) return;
        const id = Number(v.patient_id), prev = byId.get(id);
        if (prev) prev.visited = true;
        else byId.set(id, { id, name: v.patient_name || "Patient", doctor_name: v.doctor_name, treatment: v.treatment, isNew: false, visited: true });
      });
      const todays = Array.from(byId.values());
      setTodayList(todays);
      setTodayPatients(todays.length);

      // Money cards: only the ledger (invoices + payments), drafts and cancelled invoices left out
      const byPatient = ledger ? billingByPatient(ledger.invoices) : {};
      if (recent.data) setRecentPatients(recent.data.map(p => ({ ...p, billing: byPatient[Number(p.id)] ?? NO_BILLS })));
      if (ledger) {
        const paid = countedPayments(ledger.payments, ledger.invoices);
        setTodayRevenue(sumPaymentsBetween(paid, new Date(`${today}T00:00:00Z`), tomorrow));
        setRevenueThisMonth(sumPaymentsBetween(paid, monthStart));
        setRevTrend(Array.from({ length: 14 }, (_, i) => {
          const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - (13 - i));
          const next = new Date(day); next.setDate(next.getDate() + 1);
          return sumPaymentsBetween(paid, day, next);
        }));
        const open = ledger.invoices.filter(i => i.counted && i.balance > 0);
        setPendingFees(open.reduce((sum, i) => sum + i.balance, 0));
        setPendingPayments(open.filter(i => i.state === "Overdue").reduce((sum, i) => sum + i.balance, 0));
      }

      if (invItems.data && invItems.data.length > 0) {
        const counts: Record<string, number> = {};
        invItems.data.forEach(t => { counts[t.description] = (counts[t.description] || 0) + 1; });
        const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
        setTopTreatment(top?.[0] || "—");
      }

      setPendingLabs(labs.count ?? 0);

      // Recalls due within a week (table may not exist yet; ignore errors)
      const weekAhead = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      const recalls = await supabase.from("recalls").select("id", { count: "exact", head: true })
        .in("status", ["pending", "contacted"]).lte("due_date", weekAhead);
      if (!recalls.error) setRecallsDue(recalls.count ?? 0);

      const requests = await supabase.from("appointments").select("id", { count: "exact", head: true }).eq("status", "Requested");
      if (!requests.error) setBookingRequests(requests.count ?? 0);

      // Inventory: low stock and items expired / expiring within 30 days
      const { data: stock } = await supabase.from("materials").select("*");
      if (stock) {
        const soon = new Date(Date.now() + 30 * 86400000).toLocaleDateString("en-CA");
        setStockAlerts({
          low: stock.filter(m => (m.quantity ?? 0) <= 0 || (m.quantity ?? 0) <= (m.min_quantity ?? 0)).length,
          expiring: stock.filter(m => m.expiry_date && m.expiry_date <= soon).length,
        });
      }
    };
    fetchData();
  }, [router, today, clinicId]);

  const trend = trendMode === "day" ? perDay : perMonth;
  const trendMax = Math.max(1, ...trend.map(t => t.count));
  const trendSum = trend.reduce((n, t) => n + t.count, 0);
  const actions = QUICK.filter(a => !allowed || allowed.includes(a.permission));

  return (
    <div className="min-h-screen flex bg-brand-50">
      <Sidebar />
      <div className="animate-page flex-1 min-w-0 p-4 md:p-8 mt-14 md:mt-0">
        <div className="mb-6">
          <h2 className="text-2xl md:text-3xl font-semibold text-brand-800 tracking-tight">{greeting()}{userName ? `, ${userName}` : ""}</h2>
          <p className="text-sm text-gray-500 mt-1">{formatDate(new Date(), { weekday: true })} · here is what is happening at your clinic today.</p>
        </div>

        {sampleCount > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-gold/40 bg-gold/10 p-3 md:p-4">
            <p className="flex-1 text-sm text-brand-800">
              <span className="font-semibold">You are looking at sample data.</span> It is marked &quot;Sample&quot; and never affects your bills.
            </p>
            <button onClick={removeSamples} disabled={removing} className="rounded-lg border border-brand-200 bg-white px-4 py-2 text-sm font-medium text-brand-700 hover:border-gold disabled:opacity-60">
              {removing ? "Removing…" : "Remove sample data"}
            </button>
          </div>
        )}

        {bookingRequests > 0 && (
          <Link href="/dashboard/appointments" className="card-hover mb-4 flex items-center gap-3 rounded-xl border border-gold/40 bg-white p-3 md:p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold/15 text-gold"><Globe className="h-5 w-5" /></span>
            <p className="flex-1 text-sm text-brand-800">
              <span className="font-semibold">{bookingRequests} online booking request{bookingRequests === 1 ? "" : "s"}</span> waiting for you to confirm.
            </p>
            <ChevronRight className="h-4 w-4 text-brand-400" />
          </Link>
        )}

        {(stockAlerts.low > 0 || stockAlerts.expiring > 0) && (
          <Link href="/dashboard/materials" className="card-hover mb-4 flex items-center gap-3 rounded-xl border border-red-200 bg-white p-3 md:p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600"><PackageX className="h-5 w-5" /></span>
            <p className="flex-1 text-sm text-brand-800">
              <span className="font-semibold">Inventory needs attention:</span>
              {stockAlerts.low > 0 && ` ${stockAlerts.low} item${stockAlerts.low === 1 ? "" : "s"} low on stock`}
              {stockAlerts.low > 0 && stockAlerts.expiring > 0 && " ·"}
              {stockAlerts.expiring > 0 && ` ${stockAlerts.expiring} expired or expiring within 30 days`}
            </p>
            <ChevronRight className="h-4 w-4 text-brand-400" />
          </Link>
        )}

        {recallsDue > 0 && (
          <Link href="/dashboard/recalls" className="card-hover mb-4 flex items-center gap-3 rounded-xl border border-gold/40 bg-white p-3 md:p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gold/15 text-gold"><BellRing className="h-5 w-5" /></span>
            <p className="flex-1 text-sm text-brand-800">
              <span className="font-semibold">{recallsDue} patient{recallsDue === 1 ? " is" : "s are"} due for recall</span> this week. Send them a WhatsApp reminder.
            </p>
            <ChevronRight className="h-4 w-4 text-brand-400" />
          </Link>
        )}

        {/* Row 1: money, today's appointments, patient trend */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
          <div className="rounded-2xl bg-[#13244a] ring-1 ring-white/10 text-white p-5 md:p-6 shadow-sm flex flex-col" data-testid="revenue-card">
            <p className="text-xs font-semibold uppercase tracking-wide text-white/60">Revenue this month</p>
            <p className="mt-2 text-3xl md:text-4xl font-bold">{symbol} <CountUp value={revenueThisMonth} /></p>
            <p className="mt-1 text-xs text-white/60">Collected today: <span className="font-semibold text-gold">{symbol} <CountUp value={todayRevenue} /></span></p>
            <div className="mt-3 flex-1 flex items-end">{revTrend.length > 1 && <Sparkline values={revTrend} />}</div>
            <p className="text-[11px] text-white/50 mb-3">Daily collections, last 14 days</p>
            <Link href="/dashboard/billing" className="inline-flex w-fit items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 px-4 py-2 text-xs font-medium">View billing <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
          </div>

          <div className={`${card} p-5 md:p-6 flex flex-col`} data-testid="today-appointments">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-brand-800">Today&apos;s Appointments{shownAppts.length > 0 ? ` (${shownAppts.length})` : ""}</h3>
              <Link href="/dashboard/appointments" className="text-xs font-medium text-brand-600 hover:text-brand-800">View all</Link>
            </div>
            {shownAppts.length === 0 ? (
              <EmptyState icon={CalendarDays} title="No appointments today" hint="Appointments booked for today will show here." />
            ) : (
              <ul className="divide-y divide-brand-100 overflow-y-auto max-h-72">
                {shownAppts.map(a => {
                  const st = effectiveApptStatus({ status: a.status, date: a.date, time: a.time || "" });
                  return (
                    <li key={a.id} className="flex items-center gap-3 py-2.5">
                      <span className="w-12 shrink-0 text-sm font-semibold text-brand-700">{(a.time || "").slice(0, 5) || "—"}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-brand-800">{a.patient_name || "Patient"}</p>
                        <p className="truncate text-xs text-gray-500">{[a.treatment, a.doctor_name ? doctorName(a.doctor_name) : ""].filter(Boolean).join(" · ") || "—"}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${apptBadge(st)}`}>{st}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className={`${card} p-5 md:p-6`} data-testid="patients-trend">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Total patients</p>
                <p className="mt-1 text-3xl font-bold text-brand-800"><CountUp value={totalPatients} /></p>
              </div>
              <div className="flex rounded-lg bg-brand-50 p-0.5 text-xs font-medium" role="group" aria-label="Group new patients by">
                {(["day", "month"] as const).map(m => (
                  <button key={m} type="button" aria-pressed={trendMode === m} onClick={() => setTrendMode(m)}
                    className={`rounded-md px-3 py-1.5 ${trendMode === m ? "bg-gold text-[#0f1d3d] shadow-sm" : "text-brand-600 hover:text-brand-800"}`}>
                    {m === "day" ? "Day wise" : "Month wise"}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-3 text-xs text-gray-500">New patients, {trendMode === "day" ? "last 7 days" : "last 6 months"}: <span className="font-semibold text-brand-700">{trendSum}</span></p>
            <ul className="mt-2 space-y-1.5" data-testid="patients-per-day" aria-label="New patients">
              {trend.map(t => {
                const off = trendMode === "day" && isOff(t.key);
                return (
                  <li key={t.key} className="flex items-center gap-2 text-xs" data-off={off || undefined}>
                    <span className="w-20 shrink-0 text-gray-500">{t.label}{off && t.count > 0 && <span className="ml-1 rounded-full bg-brand-100 px-1 text-[9px] font-semibold text-brand-500">Off</span>}</span>
                    <span className="h-2 flex-1 rounded-full bg-brand-50 overflow-hidden"><span className={`block h-full rounded-full ${off ? "bg-brand-300" : "bg-gold"}`} style={{ width: `${(t.count / trendMax) * 100}%` }} /></span>
                    <span className={`w-8 shrink-0 text-right ${t.count > 0 ? "font-semibold text-brand-700" : "text-gray-300"}`}>
                      {t.count > 0 ? `+${t.count}` : off ? <span className="rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-500">Off</span> : "—"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Quick actions */}
        {actions.length > 0 && (
          <div className={`${card} p-4 md:p-5 mb-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3`} data-testid="quick-actions">
            {actions.map(a => (
              <Link key={a.href} href={a.href} className="card-hover flex flex-col items-center gap-2 rounded-xl p-3 text-center hover:bg-brand-50">
                <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${a.tint}`}><a.icon className="h-5 w-5" aria-hidden="true" /></span>
                <span className="text-xs font-medium text-brand-700">{a.label}</span>
              </Link>
            ))}
          </div>
        )}

        {/* Key figures */}
        <div className="stagger grid grid-cols-2 md:grid-cols-5 gap-3 md:gap-4 mb-4">
          <div className={`card-hover ${card} p-4`}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">Patients today</p>
            <p className="mt-2 text-2xl font-bold text-brand-800"><CountUp value={todayPatients} /></p>
            <p className="text-xs text-gray-400 mt-1">New + visited</p>
          </div>
          <div className={`card-hover ${card} p-4 border-l-4 border-l-orange-400`}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-600">Pending fees</p>
            <p className="mt-2 text-lg md:text-xl font-bold text-orange-600">{symbol} <CountUp value={pendingFees} /></p>
            <p className="text-xs text-gray-400 mt-1">Still to collect</p>
          </div>
          <div className={`card-hover ${card} p-4 border-l-4 border-l-red-400`}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-red-600">Overdue</p>
            <p className="mt-2 text-lg md:text-xl font-bold text-red-600">{symbol} <CountUp value={pendingPayments} /></p>
            <p className="text-xs text-gray-400 mt-1">Past due date</p>
          </div>
          <div className={`card-hover ${card} p-4`}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">Pending labs</p>
            <p className="mt-2 text-2xl font-bold text-brand-800"><CountUp value={pendingLabs} /></p>
            <p className="text-xs text-gray-400 mt-1">Awaiting delivery</p>
          </div>
          <div className={`card-hover ${card} p-4 border-l-4 border-l-gold col-span-2 md:col-span-1`}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-600">Top treatment</p>
            <p className="mt-2 text-sm font-bold text-brand-800 leading-tight">{topTreatment}</p>
            <p className="text-xs text-gray-400 mt-1">Most billed</p>
          </div>
        </div>

        {/* Today's patients and the latest registrations */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {todayList.length > 0 && (
            <div className={`${card} p-4 md:p-5 lg:col-span-1`} data-testid="today-patients">
              <h3 className="text-sm font-semibold text-brand-800 mb-3">Today&apos;s Patients ({todayList.length})</h3>
              <ul className="divide-y divide-brand-100 overflow-y-auto max-h-80">
                {todayList.map(t => (
                  <li key={t.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-brand-800">{t.name}</p>
                      <p className="truncate text-xs text-gray-500">{[t.treatment, t.doctor_name ? doctorName(t.doctor_name) : ""].filter(Boolean).join(" · ") || "—"}</p>
                    </div>
                    {t.isNew && <span className="shrink-0 rounded-full bg-gold/20 px-2.5 py-1 text-xs font-semibold text-[#8a6d12]">New</span>}
                    {t.visited && <span className="shrink-0 rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-700">Visited</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className={todayList.length > 0 ? "lg:col-span-2" : "lg:col-span-3"}>
        <div className="bg-white rounded-2xl p-4 md:p-5 border border-brand-200 shadow-sm">
          <h3 className="text-sm font-semibold text-brand-800 mb-4">Recent Patients</h3>
          {recentPatients.length === 0 ? (
            <EmptyState icon={Users} title="No patients yet" hint="New patients will appear here as you register them." />
          ) : (
            <>
              <div className="md:hidden flex flex-col gap-3">
                {recentPatients.map(p => (
                  <div key={p.id} className="border border-brand-200 rounded-xl p-3 shadow-sm">
                    <div className="flex justify-between items-start mb-1">
                      <p className="font-semibold text-brand-800 text-sm">{p.name}</p>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${badge(p.billing.status)}`}>{p.billing.status}</span>
                    </div>
                    <p className="text-xs text-gray-600">{p.treatment}</p>
                    <div className="flex justify-between mt-1">
                      <p className="text-xs text-gray-500">{doctorName(p.doctor_name) || "-"}</p>
                      <p className="text-xs font-semibold text-gray-700">{symbol} {p.billing.totalPaid.toLocaleString()}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-brand-50 border-b border-brand-200">
                    <tr>
                      <th className="text-left px-4 py-3 text-gray-600 font-semibold text-xs uppercase tracking-wide">Name</th>
                      <th className="text-left px-4 py-3 text-gray-600 font-semibold text-xs uppercase tracking-wide">Doctor</th>
                      <th className="text-left px-4 py-3 text-gray-600 font-semibold text-xs uppercase tracking-wide">Treatment</th>
                      <th className="text-left px-4 py-3 text-gray-600 font-semibold text-xs uppercase tracking-wide">Fee Paid</th>
                      <th className="text-left px-4 py-3 text-gray-600 font-semibold text-xs uppercase tracking-wide">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentPatients.map(p => (
                      <tr key={p.id} className="border-t border-brand-100 hover:bg-brand-50">
                        <td className="px-4 py-3 font-semibold text-brand-800">{p.name}</td>
                        <td className="px-4 py-3 text-gray-600">{doctorName(p.doctor_name) || "-"}</td>
                        <td className="px-4 py-3 text-gray-600">{p.treatment}</td>
                        <td className="px-4 py-3 font-medium text-gray-700">{symbol} {p.billing.totalPaid.toLocaleString()}</td>
                        <td className="px-4 py-3">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${badge(p.billing.status)}`}>{p.billing.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
          </div>
        </div>
      </div>
    </div>
  );
}
