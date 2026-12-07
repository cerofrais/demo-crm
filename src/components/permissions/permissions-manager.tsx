"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { ShieldCheck, Loader2, Check, AlertTriangle, Search, Users, Grid3x3, Columns3, Lock, RotateCcw, ToggleRight } from "lucide-react";
import { Card, Badge, Input, Select, ScrollableTabs, type TabItem } from "@/components/ui";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";
import type { PermissionMeta, PermissionGroup } from "@/lib/permissions-catalog";
import { CRM_ROLES, CRM_ROLE_TO_APP_ROLE, type CrmRole } from "@/lib/keycloak-roles";
import { ROLE_LABEL } from "@/lib/rbac";

interface UserRow {
  id: string;
  fullName: string;
  username: string;
  email: string | null;
  enabled: boolean;
  role: CrmRole | null;
  appRole: string | null;
  roleFetchError: boolean;
  permissions: string[];
}

interface PermissionsPayload {
  catalog: PermissionMeta[];
  groupOrder: PermissionGroup[];
  roles: string[];
  /** Effective lists — an edited row where there is one. */
  matrix: Record<string, string[]>;
  /** What reset restores. */
  defaults: Record<string, string[]>;
  /** Roles whose list has been changed from the built-in one. */
  overridden: string[];
  /** Never editable — unticking users.manage here would lock admins out. */
  fixedRole: string;
  users: UserRow[];
}

export function PermissionsManager() {
  const [data, setData] = useState<PermissionsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("matrix");
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<PermissionsPayload>("/api/permissions"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load permissions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const grouped = useMemo(() => {
    if (!data) return [];
    return data.groupOrder
      .map((g) => ({ group: g, perms: data.catalog.filter((p) => p.group === g) }))
      .filter((s) => s.perms.length);
  }, [data]);

  const users = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    if (!needle) return data.users;
    return data.users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(needle) ||
        u.username.toLowerCase().includes(needle) ||
        (u.email ?? "").toLowerCase().includes(needle),
    );
  }, [data, q]);

  async function togglePermission(role: string, perm: string) {
    if (!data || role === data.fixedRole) return;
    const current = data.matrix[role] ?? [];
    const next = current.includes(perm) ? current.filter((p) => p !== perm) : [...current, perm];
    setSaving(role);
    setError(null);
    // Optimistic: the matrix is a lot of small clicks and a round trip per
    // tick makes it feel broken. A failure reloads the truth.
    setData((d) =>
      d
        ? { ...d, matrix: { ...d.matrix, [role]: next }, overridden: [...new Set([...d.overridden, role])] }
        : d,
    );
    try {
      await api.put("/api/permissions/matrix", { role, permissions: next });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that change");
      await load();
    } finally {
      setSaving(null);
    }
  }

  async function resetRole(role: string) {
    setSaving(role);
    setError(null);
    try {
      await api.delete(`/api/permissions/matrix?role=${encodeURIComponent(role)}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reset that role");
    } finally {
      setSaving(null);
    }
  }

  async function changeRole(user: UserRow, role: CrmRole) {
    setSaving(user.id);
    setError(null);
    try {
      // Reuses the existing admin route, which already refuses a self-role
      // change and stamps session revocation so the new role takes effect on
      // the user's next request rather than their next sign-in.
      await api.patch(`/api/admin/users/${user.id}`, { role });
      setSaved(user.fullName);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change that role");
    } finally {
      setSaving(null);
    }
  }

  const tabs: TabItem[] = [
    { key: "matrix", label: "Role matrix", icon: <Grid3x3 className="h-3.5 w-3.5" /> },
    { key: "columns", label: "Column access", icon: <Columns3 className="h-3.5 w-3.5" /> },
    { key: "capabilities", label: "Capabilities", icon: <ToggleRight className="h-3.5 w-3.5" /> },
    { key: "users", label: `Staff (${data?.users.length ?? 0})`, icon: <Users className="h-3.5 w-3.5" /> },
  ];

  if (loading && !data) {
    return (
      <div className="flex justify-center py-16 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4 md:p-6">
      {error && <Card className="border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</Card>}

      <ScrollableTabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === "matrix" && data && (
        <Card className="overflow-hidden">
          <div className="border-b border-border p-4 pb-3">
            <h3 className="text-sm font-semibold text-foreground">What each role can do</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Click any tick to grant or remove a permission. Changes take effect on the role&apos;s
              next request — nobody has to sign in again. A role you have changed shows
              &ldquo;customised&rdquo; with an arrow to put it back to the built-in list.
              Administrator is fixed: unticking one of its permissions could lock every
              administrator out of this page.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/40">
                <tr>
                  <th className="sticky left-0 z-10 bg-muted/40 px-3 py-2 text-left text-xs font-semibold text-muted-foreground">
                    Permission
                  </th>
                  {data.roles.map((r) => (
                    <th key={r} className="px-3 py-2 text-center text-xs font-semibold text-muted-foreground">
                      <div className="flex items-center justify-center gap-1">
                        {ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}
                        {r === data.fixedRole && (
                          <Lock className="h-3 w-3 opacity-60" aria-label="Not editable" />
                        )}
                        {data.overridden.includes(r) && (
                          <button
                            type="button"
                            disabled={saving === r}
                            onClick={() => resetRole(r)}
                            title="Put this role back to its built-in permissions"
                            className="text-muted-foreground hover:text-foreground"
                          >
                            {saving === r ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>
                      {data.overridden.includes(r) && (
                        <span className="mt-0.5 block text-[10px] font-normal text-brand-700">
                          customised
                        </span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grouped.map((section) => (
                  // Fragment needs the key: the group header and its rows are
                  // siblings in one <tbody>, so they can't be wrapped in a div.
                  <Fragment key={section.group}>
                    <tr className="border-y border-border bg-secondary/50">
                      <td
                        colSpan={data.roles.length + 1}
                        className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                      >
                        {section.group}
                      </td>
                    </tr>
                    {section.perms.map((p) => (
                      <tr key={p.key} className="border-b border-border last:border-0 hover:bg-muted/20">
                        <td className="sticky left-0 z-10 bg-background px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-medium">{p.label}</span>
                            {p.sensitive && (
                              <AlertTriangle className="h-3 w-3 text-amber-600" aria-label="Sensitive" />
                            )}
                          </div>
                          <p className="mt-0.5 max-w-md text-[11px] text-muted-foreground">{p.description}</p>
                        </td>
                        {data.roles.map((r) => {
                          const fixed = r === data.fixedRole;
                          const on = data.matrix[r]?.includes(p.key) ?? false;
                          return (
                            <td key={r} className="px-3 py-2 text-center">
                              <button
                                type="button"
                                disabled={fixed || saving === r}
                                onClick={() => togglePermission(r, p.key)}
                                title={
                                  fixed
                                    ? "An administrator's permissions are fixed — unticking one here could lock every administrator out of this page"
                                    : on
                                      ? `Remove from ${ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}`
                                      : `Grant to ${ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}`
                                }
                                className={cn(
                                  "mx-auto flex h-6 w-6 items-center justify-center rounded border transition-colors",
                                  on
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                    : "border-border text-muted-foreground/40 hover:bg-muted",
                                  fixed ? "cursor-default opacity-70" : "cursor-pointer",
                                )}
                              >
                                {fixed ? (
                                  on ? <Check className="h-3.5 w-3.5" /> : <span className="text-xs">—</span>
                                ) : on ? (
                                  <Check className="h-3.5 w-3.5" />
                                ) : (
                                  <span className="text-xs">—</span>
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "columns" && <ColumnAccessMatrix />}

      {tab === "capabilities" && <RoleAccessMatrix />}

      {tab === "users" && data && (
        <>
          <div className="relative md:max-w-xs">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search staff…"
              className="h-8 pl-8 text-xs"
            />
          </div>

          {users.map((u) => (
            <Card key={u.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{u.fullName}</span>
                    {!u.enabled && <Badge className="bg-secondary text-[10px]">disabled</Badge>}
                    {u.roleFetchError && (
                      <Badge className="bg-amber-100 text-[10px] text-amber-800">role unreadable</Badge>
                    )}
                    {!u.role && !u.roleFetchError && (
                      <Badge className="bg-destructive/10 text-[10px] text-destructive">no role</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {u.username}
                    {u.email ? ` · ${u.email}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Select
                    value={u.role ?? ""}
                    disabled={saving === u.id || u.roleFetchError}
                    onChange={(e) => changeRole(u, e.target.value as CrmRole)}
                    className="h-8 w-40 text-xs"
                  >
                    {!u.role && <option value="">— no role —</option>}
                    {CRM_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[CRM_ROLE_TO_APP_ROLE[r]] ?? r}
                      </option>
                    ))}
                  </Select>
                  {saving === u.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                </div>
              </div>

              {u.roleFetchError ? (
                <p className="mt-2 text-xs text-amber-700">
                  Keycloak didn&apos;t return this user&apos;s role. This is not the same as having no
                  access — reload before changing anything, so a transient error can&apos;t be
                  mistaken for an unassigned user.
                </p>
              ) : u.permissions.length ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {data.catalog
                    .filter((p) => u.permissions.includes(p.key))
                    .map((p) => (
                      <Badge
                        key={p.key}
                        className={cn(
                          "text-[10px]",
                          p.sensitive ? "bg-amber-100 text-amber-800" : "bg-secondary",
                        )}
                        title={p.description}
                      >
                        {p.label}
                      </Badge>
                    ))}
                </div>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">
                  No permissions — this account can sign in but can&apos;t reach anything.
                </p>
              )}
            </Card>
          ))}

          {!users.length && (
            <Card className="py-12 text-center text-sm text-muted-foreground">No staff match that search.</Card>
          )}
        </>
      )}

      {saved && (
        <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md bg-foreground px-4 py-2 text-xs text-background shadow-lg">
          Updated {saved}&apos;s role.
          <button onClick={() => setSaved(null)} className="ml-3 underline">
            Dismiss
          </button>
        </div>
      )}

      <p className="pt-2 text-[11px] text-muted-foreground">
        <ShieldCheck className="mr-1 inline h-3 w-3" />
        Permissions are granted by role, not per person — what one person can do is decided by
        the role they hold and what that role grants, both of which are set on this page. You
        can&apos;t change your own role, and Administrator&apos;s own permissions can&apos;t be
        edited; those two guards are what stop an admin locking themselves out.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Column access
// ---------------------------------------------------------------------------

interface StageRow {
  id: string;
  label: string;
  description: string;
  accent: string;
  roles: string[];
  defaultRoles: string[];
  configured: boolean;
}

interface ColumnAccessPayload {
  roles: string[];
  alwaysVisibleRole: string;
  stages: StageRow[];
}

/**
 * Which roles may see the leads inside each board column.
 *
 * The sibling of the role matrix above, and deliberately a different kind of
 * thing: that one reports what the code grants and cannot be edited, this one
 * is a setting. Stage visibility used to be spelled out in code, so "let the
 * doctors see Non-Leads" meant a deploy.
 *
 * Hiding a column hides its LEADS, not the column — the pipeline reads as the
 * same shape for everyone, and a role without access sees the column locked
 * and empty. A board that silently loses a step makes people think the step
 * does not exist.
 */
function ColumnAccessMatrix() {
  const [data, setData] = useState<ColumnAccessPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<ColumnAccessPayload>("/api/permissions/stage-visibility"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load column access");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggle(stage: StageRow, role: string) {
    if (!data || role === data.alwaysVisibleRole) return;
    const next = stage.roles.includes(role)
      ? stage.roles.filter((r) => r !== role)
      : [...stage.roles, role];
    setBusy(stage.id);
    setError(null);
    // Optimistic: the grid is a lot of small clicks, and a round trip per tick
    // makes it feel broken. A failure reloads the truth.
    setData((d) =>
      d
        ? { ...d, stages: d.stages.map((s) => (s.id === stage.id ? { ...s, roles: next, configured: true } : s)) }
        : d,
    );
    try {
      await api.put("/api/permissions/stage-visibility", { stage: stage.id, roles: next });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that change");
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function reset(stage: StageRow) {
    setBusy(stage.id);
    setError(null);
    try {
      await api.delete(`/api/permissions/stage-visibility?stage=${encodeURIComponent(stage.id)}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reset that column");
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex justify-center py-16 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-3">
      {error && <Card className="border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</Card>}

      <Card className="overflow-hidden">
        <div className="border-b border-border p-4 pb-3">
          <h3 className="text-sm font-semibold text-foreground">Who can see each board column</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Every column stays on the board for everyone. Unticking a role hides the{" "}
            <span className="font-medium text-foreground">leads inside it</span> from that role — the
            column is still there, locked and empty, and its lead count is hidden too. Nobody can
            edit a lead in a column they cannot see.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="sticky left-0 z-10 bg-muted/40 px-3 py-2 text-left text-xs font-semibold text-muted-foreground">
                  Column
                </th>
                {data.roles.map((r) => (
                  <th key={r} className="px-3 py-2 text-center text-xs font-semibold text-muted-foreground">
                    {ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}
                  </th>
                ))}
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.stages.map((s) => (
                <tr key={s.id} className="border-b border-border last:border-0 hover:bg-muted/20">
                  <td className="sticky left-0 z-10 bg-background px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", s.accent)} />
                      <span className="text-xs font-medium">{s.label}</span>
                      {s.configured && (
                        <Badge className="bg-brand-100 text-[10px] text-brand-700">Customised</Badge>
                      )}
                    </div>
                    <p className="mt-0.5 max-w-md text-[11px] text-muted-foreground">{s.description}</p>
                  </td>
                  {data.roles.map((r) => {
                    const fixed = r === data.alwaysVisibleRole;
                    const on = fixed || s.roles.includes(r);
                    return (
                      <td key={r} className="px-3 py-2 text-center">
                        <button
                          type="button"
                          disabled={fixed || busy === s.id}
                          onClick={() => toggle(s, r)}
                          title={
                            fixed
                              ? "An administrator always sees every column — unticking it would lock them out of the board"
                              : on
                                ? `${ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r} can see these leads`
                                : `Hidden from ${ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}`
                          }
                          className={cn(
                            "mx-auto flex h-6 w-6 items-center justify-center rounded border transition-colors",
                            on
                              ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                              : "border-border text-muted-foreground/40 hover:bg-muted",
                            fixed ? "cursor-default opacity-70" : "cursor-pointer",
                          )}
                        >
                          {fixed ? (
                            <Lock className="h-3 w-3" />
                          ) : on ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <span className="text-xs">—</span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right">
                    {s.configured && (
                      <button
                        type="button"
                        disabled={busy === s.id}
                        onClick={() => reset(s)}
                        title="Put this column back to the built-in rule"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {busy === s.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <p className="px-1 text-[11px] text-muted-foreground">
        A column nobody has touched follows the rule built into the CRM — Sales loses a lead once it
        reaches Booking Confirmed, the Doctor sees only Doctor Consultation, and the Staff lane is
        for administrators. Changing a column here overrides that rule; the reset arrow puts it back.
      </p>
    </div>
  );
}


// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

interface RoleAccessItem {
  key: string;
  label: string;
  description: string;
  roles: string[];
  defaultRoles: string[];
  configured: boolean;
}

interface RoleAccessPayload {
  roles: string[];
  alwaysAllowedRole: string;
  items: RoleAccessItem[];
}

/**
 * Capabilities an admin can hand out without a deploy.
 *
 * Distinct from the Role matrix above, which reports what the CODE grants and
 * cannot be edited. These are business choices — who may use a tool everyone
 * can already reach — rather than security boundaries, and they are kept to a
 * named handful for that reason. See lib/role-access.ts.
 */
function RoleAccessMatrix() {
  const [data, setData] = useState<RoleAccessPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.get<RoleAccessPayload>("/api/permissions/role-access"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load capabilities");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggle(item: RoleAccessItem, role: string) {
    if (!data || role === data.alwaysAllowedRole) return;
    const next = item.roles.includes(role)
      ? item.roles.filter((r) => r !== role)
      : [...item.roles, role];
    setBusy(item.key);
    setError(null);
    setData((d) =>
      d
        ? { ...d, items: d.items.map((i) => (i.key === item.key ? { ...i, roles: next, configured: true } : i)) }
        : d,
    );
    try {
      await api.put("/api/permissions/role-access", { key: item.key, roles: next });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that change");
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function reset(item: RoleAccessItem) {
    setBusy(item.key);
    setError(null);
    try {
      await api.delete(`/api/permissions/role-access?key=${encodeURIComponent(item.key)}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reset that capability");
    } finally {
      setBusy(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex justify-center py-16 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }
  if (!data) return null;

  return (
    <div className="space-y-3">
      {error && <Card className="border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</Card>}

      <Card className="overflow-hidden">
        <div className="border-b border-border p-4 pb-3">
          <h3 className="text-sm font-semibold text-foreground">What each role may use</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Changeable here, unlike the role matrix, because these are decisions about how the team
            works rather than who may see sensitive data. A role still needs the underlying
            permission — unticking here takes a capability away, it never grants one.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/40">
              <tr>
                <th className="sticky left-0 z-10 bg-muted/40 px-3 py-2 text-left text-xs font-semibold text-muted-foreground">
                  Capability
                </th>
                {data.roles.map((r) => (
                  <th key={r} className="px-3 py-2 text-center text-xs font-semibold text-muted-foreground">
                    {ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}
                  </th>
                ))}
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.key} className="border-b border-border last:border-0 hover:bg-muted/20">
                  <td className="sticky left-0 z-10 bg-background px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium">{item.label}</span>
                      {item.configured && (
                        <Badge className="bg-brand-100 text-[10px] text-brand-700">Customised</Badge>
                      )}
                    </div>
                    <p className="mt-0.5 max-w-md text-[11px] text-muted-foreground">{item.description}</p>
                  </td>
                  {data.roles.map((r) => {
                    const fixed = r === data.alwaysAllowedRole;
                    const on = fixed || item.roles.includes(r);
                    return (
                      <td key={r} className="px-3 py-2 text-center">
                        <button
                          type="button"
                          disabled={fixed || busy === item.key}
                          onClick={() => toggle(item, r)}
                          title={
                            fixed
                              ? "An administrator always has this"
                              : on
                                ? `${ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r} can use this`
                                : `Not available to ${ROLE_LABEL[r as keyof typeof ROLE_LABEL] ?? r}`
                          }
                          className={cn(
                            "mx-auto flex h-6 w-6 items-center justify-center rounded border transition-colors",
                            on
                              ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                              : "border-border text-muted-foreground/40 hover:bg-muted",
                            fixed ? "cursor-default opacity-70" : "cursor-pointer",
                          )}
                        >
                          {fixed ? (
                            <Lock className="h-3 w-3" />
                          ) : on ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <span className="text-xs">—</span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right">
                    {item.configured && (
                      <button
                        type="button"
                        disabled={busy === item.key}
                        onClick={() => reset(item)}
                        title="Put this back to the built-in default"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        {busy === item.key ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
