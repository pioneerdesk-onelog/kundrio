import { LEAD_SOURCES } from "@/lib/gtm-rules";
import { inputCls } from "@/components/ui";

/** Auswahl der Lead-Quelle (ADR-021); Pflicht, wenn der Sub-Account es verlangt. */
export function LeadSourceSelect({ required, defaultValue, className = "" }: { required: boolean; defaultValue?: string | null; className?: string }) {
  return (
    <select name="leadSource" required={required} defaultValue={defaultValue ?? ""} aria-label="Lead-Quelle" className={`${inputCls} ${className}`}>
      <option value="">{required ? "Lead-Quelle wählen …" : "Lead-Quelle (optional)"}</option>
      {LEAD_SOURCES.map((s) => (
        <option key={s.key} value={s.key}>{s.label}</option>
      ))}
    </select>
  );
}
