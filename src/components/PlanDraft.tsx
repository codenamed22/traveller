"use client";

import { useEffect, useState } from "react";
import { Check, Copy, FileText, Route, Trash2 } from "lucide-react";
import type { SavedPlan } from "@/lib/trip";
import { planChanges, type PlanDraft } from "@/lib/plan-draft";
import { Dialog } from "./Dialog";
import { PlanPreview } from "./PlanPreview";

// What a suggested plan changes from the accepted one; nothing when there is no accepted plan to compare with.
export function PlanChanges({ lines, compared }: { lines: string[]; compared: boolean }) {
  if (!compared) return null;
  return <div className="plan-changes" aria-label="Changes from the current plan">
    <strong>Changes</strong>
    {lines.length ? <ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul> : <p>Same places on the same days.</p>}
  </div>;
}

// Copy puts the plan on the clipboard as plain text; PDF opens the printable page.
export function PlanExports({ text, onPrint, disabled = false }: { text: () => string; onPrint: () => void; disabled?: boolean }) {
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    try { await navigator.clipboard.writeText(text()); setCopied("done"); } catch { setCopied("failed"); }
  }
  return <>
    <button type="button" className="button secondary" disabled={disabled} onClick={() => void copy()}>{copied === "done" ? <Check size={15} /> : <Copy size={15} />}{copied === "done" ? "Copied" : copied === "failed" ? "Couldn't copy" : "Copy"}</button>
    <button type="button" className="button secondary" disabled={disabled} onClick={onPrint}><FileText size={15} />PDF</button>
  </>;
}

type Props = {
  city: string; draft: PlanDraft; accepted: SavedPlan | null; upToDate: boolean; busy: boolean; error: string;
  text: () => string; onPrint: () => void; onAccept: () => void; onDiscard: () => void; onReplan: () => void; onClose: () => void;
};

// A city's draft plan: what it changes, the itinerary, and the choice to use it, keep looking, or let it go.
export function DraftPlanDialog({ city, draft, accepted, upToDate, busy, error, text, onPrint, onAccept, onDiscard, onReplan, onClose }: Props) {
  const snapshot = draft.plan.snapshot!;
  const made = new Date(draft.createdAt).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return <Dialog title="Draft plan" className="planning-dialog" busy={busy} onClose={onClose}>
    <div className="planning-context"><span>{city}</span><span>Made {made}</span></div>
    {!upToDate && <p className="notice warning" role="status">{city} changed since this draft.</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <PlanChanges compared={Boolean(accepted)} lines={planChanges(accepted, { trip: snapshot.trip, days: draft.plan.days })} />
    <PlanPreview trip={snapshot.trip} schedule={snapshot.schedule} />
    <div className="dialog-actions planning-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={onDiscard}><Trash2 size={15} />Discard</button>
      <PlanExports text={text} onPrint={onPrint} disabled={busy} />
      {upToDate
        ? <button type="button" className="button primary" disabled={busy} onClick={onAccept}><Check size={15} />Use this plan</button>
        : <button type="button" className="button primary" disabled={busy} onClick={onReplan}><Route size={15} />Replan</button>}
    </div>
  </Dialog>;
}
