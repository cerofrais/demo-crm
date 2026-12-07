/**
 * Vetting the template half of an auto-reply rule, for the two routes that
 * write one (create and edit).
 *
 * It lives here rather than in either route because the checks have to be
 * identical: a rule edited into a state the create route would have refused
 * fails exactly the same way — silently, in a webhook, with nobody watching.
 */
import { ApiError } from "./api";
import type { AppRole } from "./rbac";
import { findBroadcastableDocument } from "./attachment-access";
import { checkTemplateForRule } from "./whatsapp-template-send";

export interface TemplateRuleInput {
  templateName?: string | null;
  templateLanguage?: string | null;
  templateParams?: string[];
  templateHeaderDocumentId?: string | null;
}

export interface TemplateRuleResult {
  /** What to store as the rule's reply text — the template's own body when
   *  this is a template rule, so the settings table shows what the guest
   *  reads rather than a bare template name. */
  replyText: string;
  /** The fields to write. All null/empty when the rule is free text, which is
   *  what turns a template rule back into one. */
  fields: {
    templateName: string | null;
    templateLanguage: string | null;
    templateParams: string[];
    templateHeaderDocumentId: string | null;
  };
}

const FREE_TEXT = {
  templateName: null,
  templateLanguage: null,
  templateParams: [],
  templateHeaderDocumentId: null,
} as const;

export async function resolveTemplateRule(opts: {
  number: {
    metaPhoneNumberId: string | null;
    metaAccessToken: string | null;
    wabaId: string | null;
    integration: string;
  };
  roles: AppRole[];
  input: TemplateRuleInput;
  /** The rule's own text, used when this is not a template rule. */
  fallbackText: string;
}): Promise<TemplateRuleResult> {
  const { number, roles, input, fallbackText } = opts;
  const { templateName, templateLanguage } = input;

  if (!templateName && !templateLanguage) {
    return { replyText: fallbackText, fields: { ...FREE_TEXT, templateParams: [] } };
  }
  if (!templateName || !templateLanguage) {
    throw new ApiError("VALIDATION_ERROR", "Pick a template and its language together.", 400);
  }

  // The header picture goes to every guest this rule answers, so it must be a
  // LIBRARY document — never one scoped to some other guest's record.
  if (input.templateHeaderDocumentId) {
    const header = await findBroadcastableDocument(input.templateHeaderDocumentId, roles);
    if (!header) throw new ApiError("NOT_FOUND", "That image isn't available to send", 404);
    // Meta refuses an IMAGE header that isn't one, and it would refuse it on
    // every reply the rule ever fired — so it is caught here instead.
    if (!header.mimeType.startsWith("image/")) {
      throw new ApiError("VALIDATION_ERROR", "A template header has to be an image.", 400);
    }
  }

  const params = input.templateParams ?? [];
  const { body } = await checkTemplateForRule(number, {
    name: templateName,
    language: templateLanguage,
    params,
    hasHeaderImage: Boolean(input.templateHeaderDocumentId),
  });

  return {
    replyText: body.trim() || fallbackText,
    fields: {
      templateName,
      templateLanguage,
      templateParams: params,
      templateHeaderDocumentId: input.templateHeaderDocumentId ?? null,
    },
  };
}
