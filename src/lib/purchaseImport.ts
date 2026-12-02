/**
 * Reads a spreadsheet of supplier purchases (the rows of an Excel / CSV file) into rows the
 * Purchases page can save. Pure functions only: the page shows the result as a preview and the
 * person confirms before anything is written.
 */

export const IMPORT_MAX_ROWS = 500;
export const CATEGORIES = ["Consumable", "Instrument", "Medicine", "PPE", "Other"];
export const DEFAULT_UNIT = "Piece";

export interface ImportRow {
  line: number;            // row number in the sheet (header is row 1)
  item_name: string;
  category: string;
  quantity: number;
  unit: string;            // may be blank
  price_per_unit: number;
  supplier: string;
  date: string;            // YYYY-MM-DD
  notes: string;
  errors: string[];
  warnings: string[];
}

const FIELD_ALIASES: Record<string, string[]> = {
  item_name: ["item", "itemname", "name", "product", "productname", "material", "description"],
  category: ["category", "type"],
  quantity: ["quantity", "qty", "count", "units"],
  unit: ["unit", "uom"],
  price_per_unit: ["priceperunit", "unitprice", "price", "rate", "cost", "costperunit", "priceunit"],
  total: ["total", "totalprice", "amount", "linetotal"],
  supplier: ["supplier", "suppliername", "vendor"],
  date: ["date", "purchasedate"],
  notes: ["notes", "note", "remarks", "comment"],
};

const norm = (h: unknown) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Map each sheet header to one of our fields (or nothing) */
export function mapHeaders(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  const used = new Set<string>();
  for (const h of headers) {
    const n = norm(h);
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (!used.has(field) && aliases.includes(n)) { map[h] = field; used.add(field); break; }
    }
  }
  return map;
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/** A date cell: a Date, an Excel serial number, YYYY-MM-DD, or DD/MM/YYYY (day first). Null when unreadable. */
export function readDate(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
  }
  const t = String(v ?? "").trim();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return isoOf(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return isoOf(+m[3], +m[2], +m[1]);
  return null;
}

const num = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = String(v ?? "").replace(/,/g, "").replace(/^[^\d.-]+/, "").trim();   // "Rs 1,200" -> 1200
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export interface ParsedSheet { rows: ImportRow[]; fileError: string; unknownColumns: string[] }

/** `records` are the sheet rows as objects keyed by header; `today` is YYYY-MM-DD for rows with no date */
export function parsePurchaseSheet(records: Record<string, unknown>[], today: string): ParsedSheet {
  if (records.length === 0) return { rows: [], fileError: "The file has no rows.", unknownColumns: [] };
  if (records.length > IMPORT_MAX_ROWS) return { rows: [], fileError: `The file has ${records.length} rows. Import up to ${IMPORT_MAX_ROWS} at a time.`, unknownColumns: [] };

  const headers = Array.from(new Set(records.flatMap(r => Object.keys(r))));
  const map = mapHeaders(headers);
  const fields = new Set(Object.values(map));
  const unknownColumns = headers.filter(h => !map[h]);
  if (!fields.has("item_name") || !fields.has("quantity")) {
    return { rows: [], fileError: "The file needs at least an Item column and a Quantity column. Download the template to see the layout.", unknownColumns };
  }
  const get = (r: Record<string, unknown>, field: string) => {
    const h = Object.keys(map).find(k => map[k] === field);
    return h === undefined ? undefined : r[h];
  };

  const rows: ImportRow[] = [];
  records.forEach((r, i) => {
    const errors: string[] = [], warnings: string[] = [];
    const item_name = text(get(r, "item_name"), 120);
    const qRaw = get(r, "quantity");
    const q = num(qRaw);
    if (!item_name && (qRaw === undefined || String(qRaw).trim() === "")) return;   // a blank row: skip silently
    if (!item_name) errors.push("Item name is missing.");
    let quantity = 0;
    if (q === null) errors.push("Quantity is missing or not a number.");
    else if (!Number.isInteger(q) || q < 1) errors.push("Quantity must be a whole number, at least 1.");
    else quantity = q;

    const catRaw = text(get(r, "category"), 40);
    const category = CATEGORIES.find(c => c.toLowerCase() === catRaw.toLowerCase()) || "Other";
    if (catRaw && category === "Other" && catRaw.toLowerCase() !== "other") warnings.push(`Category "${catRaw}" is not one of ours, saved as Other.`);

    const unit = text(get(r, "unit"), 20);   // blank: the inventory item's unit, else Piece

    let price = num(get(r, "price_per_unit"));
    const total = num(get(r, "total"));
    if (price === null && total !== null && quantity > 0) price = Math.round((total / quantity) * 100) / 100;
    if (price === null) { price = 0; warnings.push("No price given, saved as 0."); }
    if (price < 0) { errors.push("Price can't be negative."); price = 0; }

    const dRaw = get(r, "date");
    let date = today;
    if (dRaw !== undefined && String(dRaw).trim() !== "") {
      const d = readDate(dRaw);
      if (d) date = d; else errors.push(`Date "${String(dRaw).slice(0, 20)}" is not valid (use DD/MM/YYYY or YYYY-MM-DD).`);
    }

    rows.push({
      line: i + 2, item_name, category, quantity, unit, price_per_unit: price,
      supplier: text(get(r, "supplier"), 120), date, notes: text(get(r, "notes"), 300), errors, warnings,
    });
  });
  if (rows.length === 0) return { rows, fileError: "The file has no purchase rows.", unknownColumns };
  return { rows, fileError: "", unknownColumns };
}

/** Same item typed differently (case, extra spaces) counts as one inventory item */
export const itemKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

export const TEMPLATE_ROWS = [
  { Item: "Latex Gloves (M)", Category: "PPE", Quantity: 10, Unit: "Box", "Price per unit": 850, Supplier: "MedCo", Date: "15/06/2026", Notes: "" },
  { Item: "Composite Resin A2", Category: "Consumable", Quantity: 4, Unit: "Tube", "Price per unit": 3200, Supplier: "DentalMart", Date: "15/06/2026", Notes: "" },
];
