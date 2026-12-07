"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  FolderPlus,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button, Input, Textarea } from "@/components/ui";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";
import {
  LINK_DESCRIPTION_MAX,
  LINK_NAME_MAX,
  matchesLinkQuery,
  normalizeLinkUrl,
  type LinkFolderDTO,
  type ResourceLinkDTO,
} from "@/lib/resource-links";

/**
 * Resources → Links. The shared library of web addresses staff drop into a
 * WhatsApp message or an email, grouped into folders the same way templates
 * are.
 */
export function ResourceLinksManager({ canManage }: { canManage: boolean }) {
  const [links, setLinks] = useState<ResourceLinkDTO[] | null>(null);
  const [folders, setFolders] = useState<LinkFolderDTO[]>([]);
  const [folderId, setFolderId] = useState<string | "all" | "unfiled">("all");
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ResourceLinkDTO | "new" | null>(null);

  async function load() {
    setError(null);
    try {
      const [l, f] = await Promise.all([
        api.get<ResourceLinkDTO[]>(`/api/resource-links${showArchived ? "?includeArchived=1" : ""}`),
        api.get<LinkFolderDTO[]>("/api/resource-links/folders"),
      ]);
      setLinks(l);
      setFolders(f);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load links.");
      setLinks([]);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived]);

  const visible = useMemo(() => {
    let list = links ?? [];
    if (folderId === "unfiled") list = list.filter((l) => !l.folderId);
    else if (folderId !== "all") list = list.filter((l) => l.folderId === folderId);
    return list.filter((l) => matchesLinkQuery(l, query));
  }, [links, folderId, query]);

  async function addFolder() {
    const name = window.prompt("Folder name");
    if (!name?.trim()) return;
    setBusy(true);
    try {
      await api.post("/api/resource-links/folders", { name: name.trim() });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the folder.");
    } finally {
      setBusy(false);
    }
  }

  async function renameFolder(f: LinkFolderDTO) {
    const name = window.prompt("Rename folder", f.name);
    if (!name?.trim() || name.trim() === f.name) return;
    setBusy(true);
    try {
      await api.patch(`/api/resource-links/folders/${f.id}`, { name: name.trim() });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rename the folder.");
    } finally {
      setBusy(false);
    }
  }

  async function removeFolder(f: LinkFolderDTO) {
    // Says what happens to the contents, because "delete" on a folder
    // normally means the contents go too — here they are only unfiled.
    const ok = window.confirm(
      f.linkCount
        ? `Delete "${f.name}"? Its ${f.linkCount} link${f.linkCount === 1 ? "" : "s"} will be kept and moved to Unfiled.`
        : `Delete "${f.name}"?`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      await api.delete(`/api/resource-links/folders/${f.id}`);
      if (folderId === f.id) setFolderId("all");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the folder.");
    } finally {
      setBusy(false);
    }
  }

  async function setArchived(link: ResourceLinkDTO, archived: boolean) {
    setBusy(true);
    try {
      await api.patch(`/api/resource-links/${link.id}`, { archived });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update the link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-start justify-between gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, description or address…"
            className="pl-8"
          />
        </div>
        {canManage && (
          <>
            <Button variant="outline" onClick={addFolder} disabled={busy}>
              <FolderPlus className="h-4 w-4" /> New folder
            </Button>
            <Button onClick={() => setEditing("new")} disabled={busy}>
              <Plus className="h-4 w-4" /> Add link
            </Button>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <FilterChip active={folderId === "all"} onClick={() => setFolderId("all")}>
          All
        </FilterChip>
        {folders.map((f) => (
          <span key={f.id} className="group relative inline-flex">
            <FilterChip active={folderId === f.id} onClick={() => setFolderId(f.id)}>
              {f.name} <span className="text-muted-foreground">({f.linkCount})</span>
            </FilterChip>
            {canManage && (
              <span className="ml-1 hidden items-center gap-0.5 group-hover:inline-flex">
                <button type="button" onClick={() => renameFolder(f)} title="Rename folder">
                  <Pencil className="h-3 w-3 text-muted-foreground hover:text-foreground" />
                </button>
                <button type="button" onClick={() => removeFolder(f)} title="Delete folder">
                  <Trash2 className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                </button>
              </span>
            )}
          </span>
        ))}
        <FilterChip active={folderId === "unfiled"} onClick={() => setFolderId("unfiled")}>
          Unfiled
        </FilterChip>
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Show archived
        </label>
      </div>

      {links === null ? (
        <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          {links.length === 0
            ? canManage
              ? "No links yet. Add one and it becomes available in the WhatsApp and email composers."
              : "No links yet."
            : "Nothing matches these filters."}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {visible.map((l) => (
            <li key={l.id} className={cn("flex items-start gap-3 px-4 py-3", l.archivedAt && "opacity-60")}>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-foreground">{l.name}</span>
                  {l.folderName && (
                    <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {l.folderName}
                    </span>
                  )}
                  {l.archivedAt && (
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">Archived</span>
                  )}
                </div>
                {l.description && <p className="mt-0.5 text-sm text-muted-foreground">{l.description}</p>}
                <a
                  href={normalizeLinkUrl(l.url) ?? "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground/80 hover:text-foreground hover:underline"
                >
                  <span className="truncate">{l.url}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </div>
              {canManage && (
                <div className="flex shrink-0 items-center gap-1">
                  <Button variant="ghost" size="icon" onClick={() => setEditing(l)} title="Edit">
                    <Pencil className="h-4 w-4" />
                  </Button>
                  {l.archivedAt ? (
                    <Button variant="ghost" size="icon" onClick={() => setArchived(l, false)} title="Restore">
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setArchived(l, true)}
                      title="Archive — hides it from the composers, keeps it here"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <LinkEditor
          link={editing === "new" ? null : editing}
          folders={folders}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        active
          ? "border-brand-500 bg-brand-100 text-brand-800"
          : "border-border text-muted-foreground hover:bg-secondary",
      )}
    >
      {children}
    </button>
  );
}

function LinkEditor({
  link,
  folders,
  onClose,
  onSaved,
}: {
  link: ResourceLinkDTO | null;
  folders: LinkFolderDTO[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(link?.name ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const [description, setDescription] = useState(link?.description ?? "");
  const [folderId, setFolderId] = useState(link?.folderId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Checked as they type, with the same function the server uses — so the
  // refusal reads the same here as it would after a round trip.
  const urlProblem = url.trim() && !normalizeLinkUrl(url) ? "That doesn't look like a web address." : null;

  async function save() {
    setSaving(true);
    setError(null);
    const payload = {
      name: name.trim(),
      url: url.trim(),
      description: description.trim() || null,
      folderId: folderId || null,
    };
    try {
      if (link) await api.patch(`/api/resource-links/${link.id}`, payload);
      else await api.post("/api/resource-links", payload);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the link.");
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal>
      <div className="w-full max-w-lg rounded-lg border border-border bg-background p-5 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">{link ? "Edit link" : "Add link"}</h3>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5 text-muted-foreground" />
          </button>
        </div>

        {error && <p className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={LINK_NAME_MAX} placeholder="Detox brochure" />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Address</span>
            <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="trewellness.in/offers" />
            {urlProblem && <span className="mt-1 block text-xs text-destructive">{urlProblem}</span>}
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">
              Description <span className="font-normal text-muted-foreground">(optional)</span>
            </span>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={LINK_DESCRIPTION_MAX}
              placeholder="What this is, so whoever sends it picks the right one"
              className="min-h-[72px]"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium">Folder</span>
            <select
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="">Unfiled</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !name.trim() || !url.trim() || Boolean(urlProblem)}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {link ? "Save" : "Add link"}
          </Button>
        </div>
      </div>
    </div>
  );
}
