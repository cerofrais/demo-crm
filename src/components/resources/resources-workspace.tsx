"use client";

import { useState } from "react";
import { FileText, Link2 } from "lucide-react";
import { ScrollableTabs, type TabItem } from "@/components/ui/scrollable-tabs";
import { DocumentManager } from "@/components/documents/document-manager";
import { ResourceLinksManager } from "@/components/resources/resource-links-manager";

/**
 * Resources is two libraries answering the same question — "what do I send
 * them?" — so they share a page rather than a nav entry each. Documents are
 * files we store; links are addresses we do not.
 */
const TABS: TabItem[] = [
  { key: "documents", label: "Documents", icon: <FileText className="h-4 w-4" /> },
  { key: "links", label: "Links", icon: <Link2 className="h-4 w-4" /> },
];

export function ResourcesWorkspace({
  canDeleteDocuments,
  canManageLinks,
}: {
  canDeleteDocuments: boolean;
  canManageLinks: boolean;
}) {
  const [tab, setTab] = useState("documents");

  return (
    <div className="p-6">
      <ScrollableTabs tabs={TABS} active={tab} onChange={setTab} className="mb-4" />
      {tab === "documents" ? (
        <DocumentManager scope={{ kind: "general" }} canDelete={canDeleteDocuments} />
      ) : (
        <ResourceLinksManager canManage={canManageLinks} />
      )}
    </div>
  );
}
