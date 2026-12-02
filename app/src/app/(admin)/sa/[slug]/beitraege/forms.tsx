"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/c/SubmitButton";
import { cancelScheduled, deleteDraft, submitForApproval, type FormState } from "./actions";

export function PostActions({ slug, id, status, mayDelete }: { slug: string; id: string; status: string; mayDelete: boolean }) {
  const [s1, a1] = useActionState(submitForApproval.bind(null, slug, id), {} as FormState);
  const [s2, a2] = useActionState(cancelScheduled.bind(null, slug, id), {} as FormState);
  const [s3, a3] = useActionState(deleteDraft.bind(null, slug, id), {} as FormState);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "draft" && (
        <form action={a1}>
          <SubmitButton pending="Prüfe …">Zur Freigabe</SubmitButton>
        </form>
      )}
      {(status === "scheduled" || status === "pending_approval") && (
        <form action={a2}>
          <SubmitButton ghost pending="…" confirm="Beitrag abbrechen? Er wird wieder zum Entwurf.">Abbrechen</SubmitButton>
        </form>
      )}
      {status === "draft" && mayDelete && (
        <form action={a3}>
          <SubmitButton ghost pending="…" confirm="Entwurf löschen?">Löschen</SubmitButton>
        </form>
      )}
      <FormMessage state={s1.error || s1.ok ? s1 : s2.error || s2.ok ? s2 : s3} />
    </div>
  );
}
