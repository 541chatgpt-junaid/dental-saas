"use client";
import { useRef, useState } from "react";
import { FileSpreadsheet, X } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { saveErrorMessage, todayISO } from "@/lib/formSave";
import { DEFAULT_UNIT, IMPORT_MAX_ROWS, TEMPLATE_ROWS, itemKey, parsePurchaseSheet, type ImportRow } from "@/lib/purchaseImport";
import FormError from "@/components/FormError";

export interface ImportItem { id: number; name: string; quantity: number | null; unit: string | null }

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Upload an Excel / CSV sheet: every row becomes a purchase and its inventory item gets the stock.
 * Shows a preview first; rows with a problem are skipped, nothing is written until the person confirms.
 */
export default function PurchaseImport({ items, linkEnabled, clinicId, symbol, onClose, onDone }: {
  items: ImportItem[]; linkEnabled: boolean; clinicId: string | null; symbol: string; onClose: () => void; onDone: (added: number) => void;
}) {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const byKey = new Map(items.map(i => [itemKey(i.name), i]));
  const good = rows.filter(r => r.errors.length === 0);
  const bad = rows.length - good.length;

  const downloadTemplate = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(TEMPLATE_ROWS);
    ws["!cols"] = [{ wch: 26 }, { wch: 12 }, { wch: 10 }, { wch: 8 }, { wch: 14 }, { wch: 16 }, { wch: 12 }, { wch: 20 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Purchases");
    XLSX.writeFile(wb, "purchases-template.xlsx");
  };

  const pickFile = async (file: File | undefined) => {
    setError(""); setRows([]); setUnknown([]);
    if (!file) return;
    setFileName(file.name);
    if (file.size > MAX_BYTES) { setError("The file is larger than 2 MB."); return; }
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) { setError("Choose an Excel (.xlsx, .xls) or CSV file."); return; }
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      if (!sheet) { setError("The file has no sheet."); return; }
      const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "", raw: true });
      const parsed = parsePurchaseSheet(records, todayISO());
      if (parsed.fileError) { setError(parsed.fileError); return; }
      setRows(parsed.rows); setUnknown(parsed.unknownColumns);
    } catch {
      setError("Could not read this file. Save it as .xlsx or .csv and try again.");
    }
  };

  const reset = () => { setRows([]); setFileName(""); setError(""); setUnknown([]); if (fileRef.current) fileRef.current.value = ""; };

  const runImport = async () => {
    if (good.length === 0 || busy) return;
    setBusy(true); setError("");
    const supabase = createClient();
    let created: { id: number; name: string }[] = [];
    const idByKey = new Map<string, number>();
    if (linkEnabled) {
      // New inventory items first (stock 0, the purchases add the stock), one per distinct name
      const fresh = new Map<string, ImportRow>();
      for (const r of good) { const k = itemKey(r.item_name); if (!byKey.has(k) && !fresh.has(k)) fresh.set(k, r); }
      if (fresh.size > 0) {
        const { data, error: e } = await supabase.from("materials").insert(Array.from(fresh.values()).map(r => ({
          name: r.item_name, category: r.category, unit: r.unit || DEFAULT_UNIT, supplier: r.supplier, quantity: 0, clinic_id: clinicId,
        }))).select("id, name");
        if (e || !data) { setBusy(false); setError(saveErrorMessage(e, "inventory items")); return; }
        created = data as { id: number; name: string }[];
        created.forEach(m => idByKey.set(itemKey(m.name), m.id));
      }
      byKey.forEach((it, k) => idByKey.set(k, it.id));
    }
    const payload = good.map(r => {
      const it = byKey.get(itemKey(r.item_name));
      const unit = r.unit || it?.unit || DEFAULT_UNIT;
      return {
        item_name: r.item_name, category: r.category, quantity: r.quantity, unit,
        price_per_unit: r.price_per_unit, total_price: r.quantity * r.price_per_unit,
        supplier: r.supplier, date: r.date, notes: r.notes, clinic_id: clinicId,
        ...(linkEnabled ? { material_id: idByKey.get(itemKey(r.item_name)) ?? null } : {}),
      };
    });
    // One insert: either every purchase is saved (and the stock goes up) or none is
    const { error: pe } = await supabase.from("purchases").insert(payload);
    if (pe) {
      if (created.length > 0) await supabase.from("materials").delete().in("id", created.map(m => m.id));   // undo the new items
      setBusy(false); setError(saveErrorMessage(pe, "purchases")); return;
    }
    setBusy(false);
    onDone(good.length);
  };

  return (
    <div className="form-panel bg-white rounded-xl p-4 md:p-6 border border-brand-100 mb-6">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-brand-800">Import purchases from a file</h3>
          <p className="text-xs text-brand-500 mt-1">
            Upload an Excel or CSV sheet. Each row becomes a purchase
            {linkEnabled ? " and adds its quantity to the inventory item (a new item is created if the name is new)." : "."}
          </p>
        </div>
        <button aria-label="Close" onClick={onClose} className="text-brand-400 hover:text-brand-700"><X className="h-4 w-4" aria-hidden="true" /></button>
      </div>
      {!linkEnabled && <p className="mb-3 text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">Inventory stock will not change yet. Run supabase_purchase_stock.sql first to link purchases to inventory.</p>}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2 cursor-pointer bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 rounded-lg text-sm font-medium">
          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Choose file
          <input ref={fileRef} data-testid="import-file" type="file" accept=".xlsx,.xls,.csv" className="sr-only" onChange={e => pickFile(e.target.files?.[0])} />
        </label>
        <button type="button" onClick={downloadTemplate} className="border border-brand-200 text-brand-700 px-4 py-2 rounded-lg text-sm">Download template</button>
        {fileName && <span className="text-xs text-brand-500">{fileName}</span>}
      </div>
      <p className="mt-2 text-xs text-brand-400">Columns: Item, Quantity (needed) · Category, Unit, Price per unit, Supplier, Date (DD/MM/YYYY), Notes. Up to {IMPORT_MAX_ROWS} rows.</p>

      {rows.length > 0 && (
        <div className="mt-4">
          <p className="text-sm text-brand-800 font-medium" data-testid="import-summary">
            {good.length} ready to import{bad > 0 ? `, ${bad} with a problem (skipped)` : ""}
          </p>
          {unknown.length > 0 && <p className="text-xs text-brand-400 mt-1">Ignored columns: {unknown.join(", ")}</p>}
          <div className="mt-2 max-h-80 overflow-auto border border-brand-100 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-brand-50 sticky top-0">
                <tr>{["Row", "Item", "Qty", "Price/Unit", "Date", "Inventory", ""].map(h => <th key={h} className="text-left px-3 py-2 text-brand-700 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const it = byKey.get(itemKey(r.item_name));
                  const warn = [...r.warnings];
                  if (it && r.unit && it.unit && r.unit.toLowerCase() !== it.unit.toLowerCase()) warn.push(`Stock is counted in ${it.unit}.`);
                  return (
                    <tr key={r.line} className={`border-t border-brand-50 ${r.errors.length ? "bg-red-50" : ""}`}>
                      <td className="px-3 py-2 text-brand-400">{r.line}</td>
                      <td className="px-3 py-2 text-brand-800">{r.item_name || "—"}</td>
                      <td className="px-3 py-2">{r.quantity || "—"} {r.unit || it?.unit || DEFAULT_UNIT}</td>
                      <td className="px-3 py-2">{symbol} {r.price_per_unit.toLocaleString()}</td>
                      <td className="px-3 py-2">{r.date}</td>
                      <td className="px-3 py-2 text-brand-600">{!linkEnabled || r.errors.length ? "" : it ? `Adds to ${it.name} (${it.quantity ?? 0} now)` : "New item"}</td>
                      <td className="px-3 py-2">
                        {r.errors.map(e => <p key={e} className="text-red-600">{e}</p>)}
                        {warn.map(w => <p key={w} className="text-amber-600">{w}</p>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-brand-400">Each row adds to the stock. Importing the same file twice adds it twice.</p>
          <div className="flex gap-3 mt-3">
            <button onClick={runImport} disabled={busy || good.length === 0} className="bg-brand-600 hover:bg-brand-700 text-white px-5 py-2 rounded-lg text-sm font-medium disabled:opacity-60">
              {busy ? "Importing…" : `Import ${good.length} purchase${good.length === 1 ? "" : "s"}`}
            </button>
            <button onClick={reset} className="border border-brand-200 text-brand-700 px-5 py-2 rounded-lg text-sm">Choose another file</button>
          </div>
        </div>
      )}
    </div>
  );
}
