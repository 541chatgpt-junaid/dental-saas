import type { staffContext } from "@/lib/serverUser";

type Staff = NonNullable<Awaited<ReturnType<typeof staffContext>>>;

/**
 * True when the record (found by `col` = `value` in `table`, inside this clinic) belongs to a branch this
 * member of staff may use. Owners and un-branched clinics always pass. A missing record fails, so a
 * route answers "not found" for another branch's record exactly as it does for a record that does not exist.
 * Server only: the database applies the same rule to a person's own queries, but a service-role
 * client does not, so every server route that acts on a patient, invoice or recall by id calls this.
 */
export async function inBranch(s: Staff, table: string, col: string, value: string | number): Promise<boolean> {
  if (s.branches === null) return true;
  const { data, error } = await s.db.from(table).select("branch_id").eq(col, value).eq("clinic_id", s.clinicId).maybeSingle();
  if (error) return false;
  return !!data?.branch_id && s.branches.has(String(data.branch_id));
}

export const patientInBranch = (s: Staff, patientId: number) => inBranch(s, "patients", "id", patientId);
export const invoiceInBranch = (s: Staff, invoiceId: string) => inBranch(s, "invoices", "id", invoiceId);
