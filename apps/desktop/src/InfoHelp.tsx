import type { ReactNode } from "react";

export default function InfoHelp({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="atlas-info-help">
      <summary aria-label={label} title={label}><span aria-hidden="true">ⓘ</span></summary>
      <div className="atlas-info-content">{children}</div>
    </details>
  );
}
