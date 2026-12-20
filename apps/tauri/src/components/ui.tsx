import { Icon } from "./Icon";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useI18n } from "../context";
import type { Tone } from "../format";

export function Badge({ tone = "idle", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}><i aria-hidden="true" />{children}</span>;
}
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; busy?: boolean; icon?: ReactNode; };
export function Button({ variant = "secondary", busy = false, icon, children, className = "", disabled, ...rest }: ButtonProps) {
  return <button {...rest} type={rest.type ?? "button"} className={`button ${variant} ${className}`} disabled={disabled || busy} aria-busy={busy}>
    {busy ? <Icon name="loader" size={15} className="spin" aria-hidden="true" /> : icon}{children}
  </button>;
}
export function PageHead({ title, actions }: { title: string; desc?: string; actions?: ReactNode }) {
  return <header className="page-head"><div className="page-heading"><h1>{title}</h1></div>{actions && <div className="page-actions">{actions}</div>}</header>;
}
export function Notice({ kind = "info", children, action }: { kind?: "info" | "error" | "warn" | "ok"; children: ReactNode; action?: ReactNode }) {
  const glyph = kind === "ok" ? "success" : kind === "warn" || kind === "error" ? "warning" : "info";
  return <div className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}><Icon name={glyph} size={17} /><div className="notice-text">{children}</div>{action}</div>;
}
export function Loading({ lines = 4 }: { lines?: number }) {
  return <div className="skeleton" aria-hidden="true">{[86, 100, 64, 92, 74].slice(0, lines).map((w, i) => <div key={i} style={{ width: `${w}%` }} />)}</div>;
}
export function Stale({ retry, retryLabel }: { retry: () => void; retryLabel: string }) {
  const { copy } = useI18n();
  return <Notice kind="warn" action={<Button icon={<Icon name="refresh" size={14} />} onClick={retry}>{retryLabel}</Button>}><strong>{copy.common.staleSnapshot}</strong><span> · {copy.common.staleHint}</span></Notice>;
}
/** Persistent only for the lifetime of the component; a backend plan, not UI confirmation state. */
export function PlanBox({ item, onConfirm, onCancel, confirmLabel, busy, danger = false, note }: { item: { plan_id: string; summary: string; expires_in_secs: number }; onConfirm: () => void; onCancel: () => void; confirmLabel: string; busy: boolean; danger?: boolean; note?: string }) {
  const { copy } = useI18n();
  const [left, setLeft] = useState(Math.max(0, Math.ceil(item.expires_in_secs)));
  useEffect(() => { setLeft(Math.max(0, Math.ceil(item.expires_in_secs))); const t = setInterval(() => setLeft(v => Math.max(0, v - 1)), 1000); return () => clearInterval(t); }, [item.plan_id, item.expires_in_secs]);
  return <section className={`plan-box ${danger ? "plan-danger" : ""}`} aria-label={confirmLabel}>
    <div className="plan-head"><strong><span className="plan-symbol"><Icon name="warning" size={15} /></span>{copy.tools.pending}</strong><span className="mono plan-id">{item.plan_id}</span></div>
    <p className="plan-summary">{item.summary}</p>
    {note && <p className="small muted">{note}</p>}
    <div className="plan-expiry"><span>{copy.sms.expires} <strong className="mono">{left}</strong> {copy.sms.seconds}</span><Button variant={danger ? "danger" : "primary"} onClick={onConfirm} busy={busy} disabled={left === 0}>{confirmLabel}</Button><Button variant="secondary" onClick={onCancel} disabled={busy}>{copy.sms.cancel}</Button></div>
  </section>;
}
export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => { document.removeEventListener("keydown", onKey); prev?.focus?.(); };
  }, [onClose]);
  const { copy } = useI18n();
  return <div className="modal-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
      <div className="modal-head"><h2>{title}</h2><Button variant="ghost" aria-label={copy.actions.close} icon={<Icon name="close" size={18} />} onClick={onClose} /></div>
      <div className="modal-body">{children}</div>{footer && <div className="modal-foot">{footer}</div>}
    </div>
  </div>;
}
export function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor: string; children: ReactNode }) {
  return <div className="field"><label htmlFor={htmlFor}>{label}</label>{children}{hint && <small id={`${htmlFor}-hint`}>{hint}</small>}</div>;
}
export function valueText(v: unknown, fallback = "—"): string { return v === null || v === undefined || v === "" ? fallback : typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : Array.isArray(v) ? v.map(String).join("、") : fallback; }
