// ============================================================================
// Edge Function `account`: actions on the caller's own account.
//   action "delete-preview" -> what deleting the account will do to each household
//   action "delete"         -> deletes the account (needs confirm: "ELIMINAR")
//
// For each household of the user:
//   - only member   -> the household and all its data are deleted (files included)
//   - only admin    -> a random other member becomes admin, then the user leaves
//   - otherwise     -> the user just leaves
// Rows the user created in shared households stay (their author becomes empty).
// ============================================================================
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { corsHeadersFor, isAllowedOrigin, json, serviceClient, userFromRequest } from "../_shared/http.ts";

const BUCKETS = ["receipts", "settlement-evidence", "inbound-invoices"];

type Plan = {
  householdId: string;
  householdName: string;
  outcome: "delete-household" | "transfer-admin" | "leave";
  newAdminId?: string;
  newAdminName?: string;
};

async function buildPlan(admin: SupabaseClient, userId: string): Promise<Plan[]> {
  const { data: mine, error } = await admin.from("household_members").select("household_id, role").eq("user_id", userId);
  if (error) throw new Error(error.message);
  const plans: Plan[] = [];
  for (const m of mine ?? []) {
    const householdId = m.household_id as string;
    const [{ data: household }, { data: members }] = await Promise.all([
      admin.from("households").select("name").eq("id", householdId).maybeSingle(),
      admin.from("household_members").select("user_id, role, profiles(full_name, email)").eq("household_id", householdId),
    ]);
    const others = (members ?? []).filter((r) => r.user_id !== userId);
    const householdName = (household?.name as string) ?? "Hogar";
    if (others.length === 0) {
      plans.push({ householdId, householdName, outcome: "delete-household" });
      continue;
    }
    const otherAdmins = others.filter((r) => r.role === "admin");
    if (m.role === "admin" && otherAdmins.length === 0) {
      const pick = others[Math.floor(Math.random() * others.length)];
      const profile = (Array.isArray(pick.profiles) ? pick.profiles[0] : pick.profiles) as
        | { full_name?: string; email?: string }
        | null;
      plans.push({
        householdId,
        householdName,
        outcome: "transfer-admin",
        newAdminId: pick.user_id as string,
        newAdminName: profile?.full_name || profile?.email?.split("@")[0] || "otro miembro",
      });
      continue;
    }
    plans.push({ householdId, householdName, outcome: "leave" });
  }
  return plans;
}

/** Removes every stored file of a household (paths start with "<householdId>/"). */
async function removeHouseholdFiles(admin: SupabaseClient, householdId: string): Promise<void> {
  for (const bucket of BUCKETS) {
    for (let round = 0; round < 50; round++) {
      const { data, error } = await admin.storage.from(bucket).list(householdId, { limit: 1000 });
      if (error || !data || data.length === 0) break;
      const paths = data.filter((f) => f.name && f.id).map((f) => `${householdId}/${f.name}`);
      if (paths.length === 0) break;
      const { error: removeError } = await admin.storage.from(bucket).remove(paths);
      if (removeError) {
        console.error("account: remove files", bucket, removeError.message);
        break;
      }
      if (data.length < 1000) break;
    }
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") ?? "";
  if (origin && !isAllowedOrigin(origin)) return json({ error: "forbidden" }, 403);
  const cors = corsHeadersFor(origin);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const { user } = await userFromRequest(req);
  if (!user) return json({ error: "unauthorized" }, 401, cors);

  try {
    const body = await req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action : "";
    const admin = serviceClient();

    if (action === "delete-preview") {
      const plans = await buildPlan(admin, user.id);
      return json({ plans: plans.map(({ newAdminId: _id, ...p }) => p) }, 200, cors);
    }

    if (action === "delete") {
      if (body?.confirm !== "ELIMINAR") return json({ error: "confirmation_required" }, 400, cors);
      const plans = await buildPlan(admin, user.id);

      for (const plan of plans) {
        if (plan.outcome === "delete-household") {
          await removeHouseholdFiles(admin, plan.householdId);
          const { error } = await admin.from("households").delete().eq("id", plan.householdId);
          if (error) throw new Error(`delete household: ${error.message}`);
          continue;
        }
        if (plan.outcome === "transfer-admin" && plan.newAdminId) {
          const { error } = await admin
            .from("household_members")
            .update({ role: "admin" })
            .eq("household_id", plan.householdId)
            .eq("user_id", plan.newAdminId);
          // The household_members trigger already logs the role change in the activity
          if (error) throw new Error(`transfer admin: ${error.message}`);
        }
        const { error } = await admin
          .from("household_members")
          .delete()
          .eq("household_id", plan.householdId)
          .eq("user_id", user.id);
        if (error) throw new Error(`leave household: ${error.message}`);
      }

      // Deleting the auth user cascades to the profile and its private rows
      const { error } = await admin.auth.admin.deleteUser(user.id);
      if (error) throw new Error(`delete user: ${error.message}`);
      return json(
        {
          deleted: true,
          households: plans.map((p) => ({ name: p.householdName, outcome: p.outcome, newAdminName: p.newAdminName })),
        },
        200,
        cors
      );
    }

    return json({ error: "unknown_action" }, 400, cors);
  } catch (err) {
    console.error("account", err instanceof Error ? err.message : err);
    return json({ error: "server_error" }, 500, cors);
  }
});
