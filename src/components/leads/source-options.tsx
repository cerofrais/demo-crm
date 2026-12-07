import { CHANNEL_NAMES, FORM_SOURCE_OPTIONS } from "@/lib/lead-source";

/** The options of a source filter, after its own "All sources". A dropdown
 *  that sets one lead's source names plain "website_form" differently. */
export function SourceOptions({ websiteLabel = "Website (all forms)" }: { websiteLabel?: string }) {
  return (
    <>
      {Object.entries(CHANNEL_NAMES).map(([value, name]) => (
        <option key={value} value={value}>
          {value === "website_form" ? websiteLabel : name}
        </option>
      ))}
      <optgroup label="Website forms">
        {FORM_SOURCE_OPTIONS.map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </optgroup>
    </>
  );
}
