"use client";

import { useActionState } from "react";
import { importCloudProjectsAction, type ImportState } from "@/app/(admin)/infrastruktur/actions";
import { btnCls, inputCls, labelCls } from "@/components/ui";

export function ImportForm() {
  const [state, action, pending] = useActionState<ImportState, FormData>(importCloudProjectsAction, {});
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className={labelCls}>JSON-Datei</span>
          <input name="file" type="file" accept="application/json,.json" className={inputCls} />
        </label>
        <label className="block">
          <span className={labelCls}>… oder JSON einfügen</span>
          <textarea name="json" rows={3} className={`${inputCls} font-mono text-sm`} placeholder='[{"projectId": "…", "name": "…", "resources": []}]' />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={btnCls} disabled={pending}>{pending ? "Importiere …" : "Importieren"}</button>
        <p role="status" className="text-[15px]">
          {state.ok && <span className="text-emerald-700 dark:text-emerald-300">{state.ok}</span>}
          {state.error && <span className="text-red-700 dark:text-red-300">{state.error}</span>}
        </p>
      </div>
      {state.warnings && state.warnings.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-amber-800 dark:text-amber-200">
          {state.warnings.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </form>
  );
}
