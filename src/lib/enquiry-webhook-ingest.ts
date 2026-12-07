import { createEnquiry } from "./enquiry-service";
import { enquiryWebhookSchema } from "./validation";
import { packageTag, slugifyTag } from "./lead-tags";

/**
 * Turns an enquiry-form webhook payload into a lead. Shared by the public
 * webhook and the lead sheet check, so a lead the check pushes is created
 * exactly the way the n8n workflow's would have been — same validation, same
 * package tag, same assignment, and the same externalRef de-duplication.
 */
export async function ingestWebhookEnquiry(body: unknown, externalRef: string) {
  // `tags` is pulled out rather than spread onwards: createEnquiry takes the
  // lead's tags as `enquiryTags`, and a stray `tags` key travelling with the
  // rest of the payload would mean nothing to it.
  const { tags: rawTags, ...input } = enquiryWebhookSchema.parse(body);
  const pkgTag = input.packagePreference ? packageTag(input.packagePreference) : null;
  // Slugified here rather than trusted as sent, so a sheet tag lands on the
  // same chip a rep typing it by hand would get instead of a near-duplicate
  // sitting beside it in the picker.
  const sourceTags = (rawTags ?? []).map(slugifyTag).filter(Boolean);
  const enquiryTags = [...new Set([...(pkgTag ? [pkgTag] : []), ...sourceTags])];
  return createEnquiry(
    {
      ...input,
      note: input.intakeNotes ?? input.message,
      enquiryTags: enquiryTags.length ? enquiryTags : undefined,
      externalRef,
    },
    null, // inbound: unassigned, picked up on the board
  );
}
