import { NextResponse } from "next/server";
import { clinicOwner } from "@/lib/serverUser";
import { passwordError } from "@/lib/passwordRules";
import { isRateLimited } from "@/lib/rateLimit";

// Creates the sign-in for a new member of staff. Only a signed-in clinic owner (admin) may do this,
// the same people the database lets add a staff row: an open endpoint would let anyone create a
// confirmed login with an email and password of their choosing.
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  const o = await clinicOwner();
  if (!o) return fail("Only the clinic owner can add staff logins.", 403);
  if (await isRateLimited(o.db, request, `invite:${o.clinicId}`, { limit: 30, windowMs: 3_600_000 })) return fail("Too many staff logins were created. Please wait a little.", 429);

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 100) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return fail("Enter a valid email address.");
  if (!name) return fail("Enter the staff member's name.");
  const pwError = passwordError(body?.password);
  if (pwError) return fail(pwError);

  const { data, error } = await o.db.auth.admin.createUser({
    email,
    password: body.password,
    email_confirm: true,
    user_metadata: { name },
  });
  if (error) return fail(error.message);
  return NextResponse.json({ success: true, userId: data.user.id });
}
