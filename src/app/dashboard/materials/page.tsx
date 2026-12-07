"use client";
import { Fragment, useState, useEffect } from "react";
import { formatDate } from "@/lib/dateFormat";
import EmptyState from "@/components/EmptyState";
import { Boxes, PackageX, Pencil, Trash2, TriangleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import { useCurrency } from "@/lib/useCurrency";
import { useClinic } from "@/lib/ClinicContext";
import FormError from "@/components/FormError";
import { dateOrNull, firstError, readAmount, saveErrorMessage, todayISO } from "@/lib/formSave";

interface Material {
  id: number;
  name: string;
  category: string;
  quantity: number;
  unit: string;
  min_quantity: number;
  price: number;
  supplier: string;
  user_id: string;
  expiry_date?: string | null;
}

const daysUntil = (iso: string) => Math.round((new Date(`${iso}T00:00:00`).getTime() - new Date(`${todayISO()}T00:00:00`).getTime()) / 86400000);
/** expired / expiring within 30 days / ok */
const expiryState = (m: Material) => !m.expiry_date ? "none" : daysUntil(m.expiry_date) < 0 ? "expired" : daysUntil(m.expiry_date) <= 30 ? "soon" : "ok";
const fmtExpiry = (iso: string) => formatDate(iso);

const PRESET_CATS = ["Consumable", "Instrument", "Medicine", "PPE", "Other"];
const CUSTOM = "Custom";
const catOf = (m: Material) => (m.category || "").trim() || "Other";

/** Nothing left: shown with a red alert, whatever the minimum is set to */
const isOut = (m: Material) => (Number(m.quantity) || 0) <= 0;
const isLow = (m: Material) => !isOut(m) && (Number(m.quantity) || 0) <= (Number(m.min_quantity) || 0);

function StockBadge({ m, small }: { m: Material; small?: boolean }) {
  const exp = expiryState(m);
  const [label, cls] = isOut(m) ? ["Out of stock", "bg-red-600 text-white"]
    : exp === "expired" ? ["Expired", "bg-red-100 text-red-700"]
    : isLow(m) ? ["Low Stock", "bg-red-100 text-red-700"]
    : exp === "soon" ? ["Expiring soon", "bg-orange-100 text-orange-700"]
    : ["In Stock", "bg-green-100 text-green-700"];
  return <span className={`${small ? "px-2 py-0.5" : "px-2 py-1"} rounded-full text-xs font-medium whitespace-nowrap ${cls}`}>{label}</span>;
}

export default function Materials() {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("All");                 // category chip filter
  const [customCategory, setCustomCategory] = useState("");
  const [form, setForm] = useState({
    name: "", category: "Consumable", quantity: "",
    unit: "Box", min_quantity: "", price: "", supplier: "", expiry_date: "",
  });
  const router = useRouter();
  const { symbol } = useCurrency();
  const { clinicId } = useClinic();
  const [hadExpiry, setHadExpiry] = useState(false);
  const [saveError, setSaveError] = useState("");

  const fetchMaterials = async () => {
    const supabase = createClient();
    const { data } = await supabase.from("materials").select("*").order("name", { ascending: true });
    if (data) setMaterials(data);
  };

  useEffect(() => {
    const checkUser = async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) router.push("/");
    };
    checkUser();
    fetchMaterials();
  }, [router]);

  const resetForm = () => {
    setForm({ name: "", category: "Consumable", quantity: "", unit: "Box", min_quantity: "", price: "", supplier: "", expiry_date: "" });
    setCustomCategory("");
    setShowForm(false);
    setEditingId(null);
    setSaveError("");
  };

  /** Validated row from the form, or an error message naming the problem */
  const materialRow = () => {
    const qty = readAmount(form.quantity, "Quantity");
    const min = readAmount(form.min_quantity, "Minimum quantity");
    const price = readAmount(form.price, "Price");
    const custom = customCategory.trim().replace(/\s+/g, " ");
    const error = firstError(!form.name.trim() && "Material name is required.", form.category === CUSTOM && !custom && "Type the name of the custom category.", qty.error, min.error, price.error);
    if (error) return { error, row: null };
    return {
      error: null,
      row: {
        name: form.name.trim(), category: form.category === CUSTOM ? custom.slice(0, 40) : form.category, quantity: qty.value, unit: form.unit,
        min_quantity: min.value, price: price.value, supplier: form.supplier,
      },
    };
  };

  const handleAdd = async () => {
    const { error: invalid, row } = materialRow();
    if (!row) { setSaveError(invalid!); return; }
    setLoading(true);
    setSaveError("");
    const expiry = dateOrNull(form.expiry_date);
    const { error } = await createClient().from("materials").insert([{ ...row, ...(expiry ? { expiry_date: expiry } : {}), clinic_id: clinicId }]);
    setLoading(false);
    // On failure the form stays open with everything typed
    if (error) { setSaveError(saveErrorMessage(error, "material")); return; }
    resetForm();
    fetchMaterials();
  };

  const handleEdit = async () => {
    if (!editingId) return;
    const { error: invalid, row } = materialRow();
    if (!row) { setSaveError(invalid!); return; }
    setLoading(true);
    setSaveError("");
    const expiry = dateOrNull(form.expiry_date);
    const { error } = await createClient().from("materials").update({
      ...row, ...(expiry ? { expiry_date: expiry } : hadExpiry ? { expiry_date: null } : {}),
    }).eq("id", editingId);
    setLoading(false);
    if (error) { setSaveError(saveErrorMessage(error, "material")); return; }
    resetForm();
    fetchMaterials();
  };

  const openEdit = (m: Material) => {
    setHadExpiry(!!m.expiry_date);
    setEditingId(m.id);
    setSaveError("");
    const preset = PRESET_CATS.includes(m.category);
    setCustomCategory(preset ? "" : m.category || "");
    setForm({
      name: m.name, category: preset ? m.category : CUSTOM,
      quantity: m.quantity.toString(), unit: m.unit,
      min_quantity: m.min_quantity.toString(),
      price: m.price.toString(), supplier: m.supplier || "",
      expiry_date: m.expiry_date || "",
    });
    setShowForm(false);
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Delete this material?")) return;
    const supabase = createClient();
    const { error } = await supabase.from("materials").delete().eq("id", id);
    if (error) alert(saveErrorMessage(error, "material").replace("save", "delete"));
    fetchMaterials();
  };

  const updateQuantity = async (material: Material, change: number) => {
    const supabase = createClient();
    const newQty = material.quantity + change;
    if (newQty < 0) return;
    const { error } = await supabase.from("materials").update({ quantity: newQty }).eq("id", material.id);
    if (error) alert(saveErrorMessage(error, "stock change"));
    fetchMaterials();
  };

  const outOfStock = materials.filter(isOut);
  const lowStock = materials.filter(isLow);
  const q = search.trim().toLowerCase();
  // Categories in use: the usual ones first, then any the clinic made up
  const catCounts = new Map<string, number>();
  materials.forEach(m => catCounts.set(catOf(m), (catCounts.get(catOf(m)) || 0) + 1));
  const cats = [...PRESET_CATS.filter(c => catCounts.has(c)), ...Array.from(catCounts.keys()).filter(c => !PRESET_CATS.includes(c)).sort()];
  const catRank = (m: Material) => cats.indexOf(catOf(m));
  const shown = materials
    .filter(m => cat === "All" || catOf(m) === cat)
    .filter(m => !q || [m.name, m.category, m.supplier].some(v => (v || "").toLowerCase().includes(q)))
    .sort((a, b) => catRank(a) - catRank(b) || (a.name || "").localeCompare(b.name || ""));
  const startsGroup = (i: number) => i === 0 || catOf(shown[i]) !== catOf(shown[i - 1]);
  const groupSize = (c: string) => shown.filter(m => catOf(m) === c).length;
  const expired = materials.filter(m => expiryState(m) === "expired");
  const expiringSoon = materials.filter(m => expiryState(m) === "soon");
  const showAnyForm = showForm || !!editingId;

  return (
    <div className="min-h-screen flex bg-brand-50">
      <Sidebar />
      <div className="animate-page flex-1 p-4 md:p-8 mt-14 md:mt-0">
        <div className="flex justify-between items-center mb-6">
          <div>
            <h2 className="text-xl md:text-2xl font-semibold text-brand-800">Inventory</h2>
            <p className="text-sm text-brand-600 mt-1">Total: {materials.length} items</p>
          </div>
          <button onClick={() => { resetForm(); setShowForm(true); }} className="bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 md:px-5 md:py-2.5 rounded-lg text-sm font-medium">+ Add</button>
        </div>

        {(lowStock.length > 0 || expired.length > 0 || expiringSoon.length > 0) && (
          <div className="stagger mb-6 grid gap-3 md:grid-cols-3">
            {([
              ["Low stock", lowStock, "border-red-200 bg-red-50 text-red-700", (m: Material) => `${m.quantity} ${m.unit} left`],
              ["Expired", expired, "border-red-200 bg-red-50 text-red-700", (m: Material) => `expired ${fmtExpiry(m.expiry_date!)}`],
              ["Expiring in 30 days", expiringSoon, "border-orange-200 bg-orange-50 text-orange-700", (m: Material) => `in ${daysUntil(m.expiry_date!)} days`],
            ] as const).filter(([, list]) => list.length > 0).map(([title, list, cls, detail]) => (
              <div key={title} className={`rounded-xl border p-4 ${cls}`}>
                <p className="mb-2 text-sm font-semibold"><TriangleAlert className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />{title} ({list.length})</p>
                <ul className="space-y-1 text-xs">
                  {list.slice(0, 6).map(m => <li key={m.id}><span className="font-medium">{m.name}</span> · {detail(m)}</li>)}
                  {list.length > 6 && <li>+{list.length - 6} more</li>}
                </ul>
              </div>
            ))}
          </div>
        )}

        {showAnyForm && (
          <div className="form-panel bg-white rounded-xl p-4 md:p-6 border border-brand-100 mb-6">
            <h3 className="text-sm font-semibold text-brand-800 mb-4">{editingId ? "Edit Material" : "New Material"}</h3>
            <FormError message={saveError} />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
              <input placeholder="Material Name" value={form.name} onChange={e => setForm({...form, name: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold" />
              <select value={form.category} onChange={e => setForm({...form, category: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold">
                <option>Consumable</option><option>Instrument</option><option>Medicine</option><option>PPE</option><option>Other</option><option value={CUSTOM}>Custom…</option>
              </select>
              {form.category === CUSTOM && (
                <input aria-label="Custom category" placeholder="New category name (e.g. Orthodontics)" maxLength={40} value={customCategory} onChange={e => setCustomCategory(e.target.value)} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold md:col-span-2" />
              )}
              <input placeholder="Quantity" type="number" value={form.quantity} onChange={e => setForm({...form, quantity: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold" />
              <select value={form.unit} onChange={e => setForm({...form, unit: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold">
                <option>Box</option><option>Piece</option><option>Pack</option><option>Bottle</option><option>Tube</option><option>Roll</option>
              </select>
              <input placeholder="Min Quantity (Low Stock Alert)" type="number" value={form.min_quantity} onChange={e => setForm({...form, min_quantity: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold" />
              <input placeholder={`Price per Unit (${symbol})`} type="number" value={form.price} onChange={e => setForm({...form, price: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold" />
              <input placeholder="Supplier Name" value={form.supplier} onChange={e => setForm({...form, supplier: e.target.value})} className="border border-brand-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold" />
              <label className="flex items-center gap-3 rounded-lg border border-brand-200 px-3 py-1 text-sm text-brand-600 focus-within:border-gold focus-within:ring-2 focus-within:ring-gold/50">
                <span className="whitespace-nowrap text-xs">Expiry date</span>
                <input type="date" value={form.expiry_date} onChange={e => setForm({...form, expiry_date: e.target.value})} aria-label="Expiry date (optional)" className="w-full border-0 bg-transparent py-1 text-sm focus:outline-none" />
              </label>
            </div>
            <div className="flex gap-3 mt-4">
              <button onClick={editingId ? handleEdit : handleAdd} disabled={loading} className="bg-brand-600 hover:bg-brand-700 text-white px-5 py-2 rounded-lg text-sm font-medium disabled:opacity-60">
                {loading ? "Saving…" : editingId ? "Update Material" : "Save Material"}
              </button>
              <button onClick={resetForm} className="border border-brand-200 text-brand-700 px-5 py-2 rounded-lg text-sm">Cancel</button>
            </div>
          </div>
        )}

        <div className="mb-4">
          <input aria-label="Search inventory" placeholder="Search item, category or supplier…" value={search} onChange={e => setSearch(e.target.value)} className="w-full border border-brand-200 rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gold/50 focus:border-gold bg-white" />
        </div>

        {cats.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by category" data-testid="category-chips">
            {["All", ...cats].map(c => (
              <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${cat === c ? "bg-brand-600 text-white" : "bg-white text-brand-700 border border-brand-200 hover:border-gold"}`}>
                {c} <span className={cat === c ? "text-white/70" : "text-brand-400"}>{c === "All" ? materials.length : catCounts.get(c)}</span>
              </button>
            ))}
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
          {/* Dedicated column: everything that has run out */}
          <aside className="order-first lg:order-last rounded-xl border border-red-200 bg-red-50 p-4 lg:sticky lg:top-4" data-testid="out-of-stock-column" aria-label="Out of stock">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-red-700"><PackageX className="h-4 w-4" aria-hidden="true" />Out of stock ({outOfStock.length})</p>
            {outOfStock.length === 0 ? (
              <p className="text-xs text-red-600/80">Nothing has run out. Items that reach 0 are listed here.</p>
            ) : (
              <ul className="space-y-2 max-h-[28rem] overflow-y-auto">
                {outOfStock.map(m => (
                  <li key={m.id} className="rounded-lg bg-white border border-red-100 px-3 py-2">
                    <p className="text-sm font-medium text-brand-800">{m.name}</p>
                    <p className="text-xs text-red-600">0 {m.unit} left · {catOf(m)}{m.supplier ? ` · ${m.supplier}` : ""}</p>
                  </li>
                ))}
              </ul>
            )}
          </aside>

        <div className="bg-white rounded-xl border border-brand-100 overflow-hidden min-w-0">
          <div className="md:hidden divide-y divide-brand-50">
            {materials.length === 0 ? (
              <EmptyState icon={Boxes} title="No materials yet" hint="Add items to keep track of your clinic's stock." />
            ) : shown.length === 0 ? (
              <EmptyState icon={Boxes} title="No items found" hint="Try a different search." />
            ) : (
              shown.map((m, i) => (
                <Fragment key={m.id}>
                {startsGroup(i) && <p className="bg-brand-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-brand-500">{catOf(m)} ({groupSize(catOf(m))})</p>}
                <div className={`p-4 ${isOut(m) ? "bg-red-50" : ""}`}>
                  <div className="flex justify-between items-start mb-1">
                    <div>
                      <p className="font-medium text-brand-800 text-sm">{m.name}</p>
                      <p className="text-xs text-brand-500">{m.category} · {m.supplier}</p>
                    </div>
                    <StockBadge m={m} small />
                  </div>
                  <div className="flex justify-between items-center mt-2">
                    <p className="text-xs text-brand-600">{m.quantity} {m.unit} · {symbol} {m.price}/unit{m.expiry_date ? ` · exp ${fmtExpiry(m.expiry_date)}` : ""}</p>
                    <div className="flex gap-2">
                      <button onClick={() => updateQuantity(m, 1)} className="bg-brand-100 text-brand-700 px-2 py-1 rounded text-xs font-medium">+1</button>
                      <button onClick={() => updateQuantity(m, -1)} className="bg-red-100 text-red-700 px-2 py-1 rounded text-xs font-medium">-1</button>
                      <button aria-label="Edit" title="Edit" onClick={() => openEdit(m)} className="text-brand-600 text-xs font-medium"><Pencil className="inline h-4 w-4" aria-hidden="true" /></button>
                      <button aria-label="Delete" title="Delete" onClick={() => handleDelete(m.id)} className="text-red-400 text-xs font-medium"><Trash2 className="inline h-4 w-4" aria-hidden="true" /></button>
                    </div>
                  </div>
                </div>
                </Fragment>
              ))
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-brand-50">
                <tr>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Name</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Category</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Quantity</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Price/Unit</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Supplier</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Expiry</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Status</th>
                  <th className="text-left px-4 py-3 text-brand-700 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {materials.length === 0 ? (
                  <tr><td colSpan={8}><EmptyState icon={Boxes} title="No materials yet" hint="Add items to keep track of your clinic's stock." /></td></tr>
                ) : shown.length === 0 ? (
                  <tr><td colSpan={8}><EmptyState icon={Boxes} title="No items found" hint="Try a different search." /></td></tr>
                ) : (
                  shown.map((m, i) => (
                    <Fragment key={m.id}>
                    {startsGroup(i) && <tr className="bg-brand-50"><td colSpan={8} className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-brand-500">{catOf(m)} ({groupSize(catOf(m))})</td></tr>}
                    <tr className={`border-t border-brand-50 hover:bg-brand-50 ${isOut(m) ? "bg-red-50" : ""}`}>
                      <td className="px-4 py-3 font-medium text-brand-800">{m.name}</td>
                      <td className="px-4 py-3 text-brand-700">{m.category}</td>
                      <td className={`px-4 py-3 ${isOut(m) ? "text-red-600 font-semibold" : "text-brand-700"}`}>{m.quantity} {m.unit}</td>
                      <td className="px-4 py-3 text-brand-700">{symbol} {m.price}</td>
                      <td className="px-4 py-3 text-brand-700">{m.supplier}</td>
                      <td className={`px-4 py-3 whitespace-nowrap ${expiryState(m) === "expired" ? "text-red-600 font-medium" : expiryState(m) === "soon" ? "text-orange-600 font-medium" : "text-brand-700"}`}>{m.expiry_date ? fmtExpiry(m.expiry_date) : "—"}</td>
                      <td className="px-4 py-3">
                        <StockBadge m={m} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex gap-2">
                          <button onClick={() => updateQuantity(m, 1)} className="bg-brand-100 text-brand-700 px-2 py-1 rounded text-xs">+1</button>
                          <button onClick={() => updateQuantity(m, -1)} className="bg-red-100 text-red-700 px-2 py-1 rounded text-xs">-1</button>
                          <button onClick={() => openEdit(m)} className="text-brand-600 text-xs font-medium"><Pencil className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />Edit</button>
                          <button aria-label="Delete" title="Delete" onClick={() => handleDelete(m.id)} className="text-red-400 text-xs font-medium"><Trash2 className="inline h-4 w-4" aria-hidden="true" /></button>
                        </div>
                      </td>
                    </tr>
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}