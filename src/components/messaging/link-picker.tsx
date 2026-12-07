"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, Link2, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui";
import { api } from "@/lib/client";
import { cn } from "@/lib/utils";
import {
  formatLinkForHtml,
  formatLinkForText,
  groupLinksByFolder,
  matchesLinkQuery,
  type ResourceLinkDTO,
} from "@/lib/resource-links";

/**
 * "Link" button + popover for the WhatsApp and email composers, mirroring
 * TemplatePicker's interaction.
 *
 * Picking a link APPENDS to whatever is already typed rather than replacing
 * it, which is the difference between this and a template: a template is the
 * whole message, a link is something you add to a message you are writing.
 *
 * `format` decides what the caller gets. The email composer takes HTML (a
 * real anchor, so it is clickable); WhatsApp takes text with the bare URL
 * last on its own line, which is the only shape WhatsApp linkifies and
 * previews.
 */
/** One stable key for a folder name, with a slot for "no folder". */
function keyOf(folder: string | null): string {
  return folder ?? "__unfiled";
}

export function LinkPicker({
  onSelect,
  format = "text",
  openUpward = false,
  align = "right",
  disabled = false,
}: {
  onSelect: (snippet: string, link: ResourceLinkDTO) => void;
  format?: "text" | "html";
  openUpward?: boolean;
  align?: "left" | "right";
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<ResourceLinkDTO[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  /** Folders the reader has opened. Empty = everything closed. */
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  // The library is one list for everyone, so it is fetched once per mount and
  // filtered in the browser — a keystroke-per-request search would be slower
  // and no more correct.
  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 0);
  }, [open]);

  function toggle() {
    setOpen((o) => !o);
    if (links === null) {
      setLoading(true);
      api
        .get<ResourceLinkDTO[]>("/api/resource-links")
        .then((fetched) => {
          setLinks(fetched);
          // One folder is not a structure to navigate, so it starts open
          // rather than making the reader click to reach the only thing
          // there. Seeded once, not forced at render: forcing it made the
          // chevron on that folder a click that did nothing.
          const initial = groupLinksByFolder(fetched);
          if (initial.length === 1) setOpenFolders(new Set([keyOf(initial[0].folder)]));
        })
        .catch(() => setLinks([]))
        .finally(() => setLoading(false));
    }
  }

  const groups = useMemo(
    () => groupLinksByFolder((links ?? []).filter((l) => matchesLinkQuery(l, query))),
    [links, query],
  );

  /**
   * Searching opens everything: a hit inside a closed folder that stayed
   * closed would read as "no results" to whoever typed it.
   *
   * With a single folder there is no structure to navigate, so it opens
   * rather than making the reader click once to see the only thing there.
   */
  const searching = query.trim().length > 0;
  const isOpen = (folder: string | null) => searching || openFolders.has(keyOf(folder));

  function toggleFolder(folder: string | null) {
    const key = keyOf(folder);
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function pick(l: ResourceLinkDTO) {
    onSelect(format === "html" ? formatLinkForHtml(l) : formatLinkForText(l), l);
    setOpen(false);
    setQuery("");
  }

  return (
    <div ref={rootRef} className="relative">
      <Button
        type="button"
        variant="outline"
        size="icon"
        onClick={toggle}
        disabled={disabled}
        title="Insert a link from Resources"
      >
        <Link2 className="h-4 w-4" />
      </Button>

      {open && (
        <div
          className={cn(
            "absolute z-20 w-80 rounded-md border border-border bg-popover shadow-lg",
            align === "left" ? "left-0" : "right-0",
            openUpward ? "bottom-full mb-1" : "top-full mt-1",
          )}
        >
          <div className="border-b border-border p-2">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search links…"
                className="w-full rounded-md border border-border bg-background py-1.5 pl-7 pr-2 text-sm outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto py-1">
            {loading && (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading…
              </div>
            )}
            {!loading && links?.length === 0 && (
              <p className="px-3 py-3 text-sm text-muted-foreground">
                No links yet — an admin can add them under Resources → Links.
              </p>
            )}
            {!loading && links && links.length > 0 && groups.length === 0 && (
              <p className="px-3 py-3 text-sm text-muted-foreground">Nothing matches “{query}”.</p>
            )}
            {!loading &&
              groups.map((g) => {
                const open = isOpen(g.folder);
                return (
                  <div key={keyOf(g.folder)}>
                    <button
                      type="button"
                      onClick={() => toggleFolder(g.folder)}
                      aria-expanded={open}
                      className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left transition-colors hover:bg-secondary"
                    >
                      {open ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                      {open ? (
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                        {g.folder ?? "Unfiled"}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">{g.links.length}</span>
                    </button>
                    {open &&
                      g.links.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => pick(l)}
                          /* Indented past the folder's chevron so the nesting
                             is visible without a tree line. */
                          className="block w-full py-2 pl-8 pr-3 text-left text-sm transition-colors hover:bg-secondary"
                        >
                          <span className="block truncate font-medium text-foreground">{l.name}</span>
                          {l.description && (
                            <span className="block truncate text-xs text-muted-foreground">{l.description}</span>
                          )}
                          <span className="block truncate text-xs text-muted-foreground/80">{l.url}</span>
                        </button>
                      ))}
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
}
