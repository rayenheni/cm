import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRoute } from "@/router";
import { useSeo } from "@/lib/seo";
import { useCabinet, useT } from "@/i18n";
import { cn } from "@/utils/cn";
import { PageHeader } from "@/components/Blocks";
import { Reveal } from "@/components/Reveal";
import { Check, Clock, Phone, Search, WhatsApp } from "@/components/Icons";
import { api, ApiError } from "@/lib/api";
import type { ReservationStatus, ReservationTracking, Urgency } from "@/lib/api-types";

const CODE_PATTERN = /^CMCB-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
/** Accepts pasted values with spaces, lowercase, or without hyphens. */
function normalizeCode(raw: string): string {
  const compact = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = compact.startsWith("CMCB") ? compact.slice(4) : compact;
  return body.length === 8 ? `CMCB-${body.slice(0, 4)}-${body.slice(4)}` : compact;
}

export function TrackingPage() {
  const t = useT();
  const cabinet = useCabinet();
  const route = useRoute();
  useSeo({ titre: t.track.docTitle, noindex: true });
  const [code, setCode] = useState(normalizeCode(route.query.get("ref") ?? ""));
  const [result, setResult] = useState<ReservationTracking | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const search = async (value: string) => {
    const normalized = normalizeCode(value);
    setCode(normalized);
    if (!CODE_PATTERN.test(normalized)) { setError(t.track.errFormat); setResult(null); return; }
    setBusy(true); setError("");
    try {
      const data = await api<{ reservation: ReservationTracking }>(`/reservations/track?code=${encodeURIComponent(normalized)}`);
      setResult(data.reservation);
    } catch (err) {
      setResult(null);
      if (err instanceof ApiError) setError(err.status === 404 ? t.track.errNotFound : err.status === 400 ? t.track.errFormat : t.track.errNetwork);
      else setError(t.track.errNetwork);
    } finally { setBusy(false); }
  };

  // A link from the receipt can open the page with ?ref= pre-filled (read once on mount).
  const fromLink = useRef(normalizeCode(route.query.get("ref") ?? ""));
  useEffect(() => {
    if (CODE_PATTERN.test(fromLink.current)) void search(fromLink.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void search(code); };
  const reset = () => { setResult(null); setError(""); setCode(""); inputRef.current?.focus(); };

  const statusLabels: Record<ReservationStatus, string> = { new: t.track.statusNew, contacted: t.track.statusContacted, closed: t.track.statusClosed };
  const urgencyLabels: Record<Urgency, string> = { normal: t.track.urgencyLabels[0], "48h": t.track.urgencyLabels[1], urgent: t.track.urgencyLabels[2] };
  const steps = [t.track.step1, t.track.step2, t.track.step3];
  const activeStep = result ? (result.status === "new" ? 0 : result.status === "contacted" ? 1 : 2) : -1;
  const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { timeZone: "Africa/Tunis", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <>
      <PageHeader
        eyebrow={t.track.headerEyebrow}
        crumbs={[{ label: t.track.headerCrumb }]}
        title={<>{t.track.headerTitleA} <em className="text-gold-400 italic">{t.track.headerTitleB}</em></>}
        subtitle={t.track.headerSub}
      />

      <section className="py-16 sm:py-20">
        <div className="container-x grid items-start gap-10 lg:grid-cols-[1fr_1.1fr] lg:gap-14">
          <div className="rounded-xl border border-sand-300 bg-white p-7 shadow-soft sm:p-9">
            <form onSubmit={onSubmit} noValidate aria-busy={busy}>
              <label htmlFor="track-code" className="field-label">{t.track.label}</label>
              <input
                ref={inputRef}
                id="track-code"
                type="text"
                dir="ltr"
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                maxLength={24}
                value={code}
                onChange={(event) => { setCode(normalizeCode(event.target.value)); setError(""); }}
                placeholder={t.track.placeholder}
                className={cn("field font-mono tracking-[0.12em] uppercase", error && "field-error")}
                aria-invalid={!!error}
                aria-describedby="track-help"
              />
              <p id="track-help" className="mt-2 text-xs text-ink-400">{t.track.help}</p>
              {error && <p role="alert" className="mt-3 rounded-lg border border-danger/30 bg-red-50 p-3 text-sm text-danger">{error}</p>}
              <button type="submit" disabled={busy} className="btn-wine mt-6 w-full disabled:cursor-wait disabled:opacity-80">
                {busy ? t.track.searching : <>{t.track.submit} <Search className="h-4 w-4" /></>}
              </button>
            </form>
            {result && (
              <button type="button" onClick={reset} className="mt-4 w-full cursor-pointer text-sm font-medium text-ink-600 underline decoration-gold-500/60 underline-offset-4 hover:text-wine-700">
                {t.track.newSearch}
              </button>
            )}
          </div>

          <Reveal delay={80}>
            {result ? (
              <div className="rounded-xl border border-sand-300 bg-white p-7 shadow-soft sm:p-9" role="status" aria-live="polite">
                <p className="text-[11px] font-medium tracking-[0.22em] text-ink-400 uppercase">{t.track.foundTitle}</p>
                <p className="mt-2 font-mono text-2xl font-semibold tracking-[0.12em] text-wine-800" dir="ltr">{result.code}</p>
                <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-cream-100 px-3 py-1.5 text-[13px] font-medium text-wine-800">
                  <Clock className="h-4 w-4 text-gold-600" /> {statusLabels[result.status]}
                </p>

                <dl className="mt-6 grid gap-3 border-y border-sand-300 py-5 text-sm sm:grid-cols-2">
                  <div><dt className="text-xs text-ink-400 uppercase">{t.track.area}</dt><dd className="mt-0.5 text-ink-900">{result.domain}</dd></div>
                  <div><dt className="text-xs text-ink-400 uppercase">{t.track.urgency}</dt><dd className="mt-0.5 text-ink-900">{urgencyLabels[result.urgency]}</dd></div>
                  <div><dt className="text-xs text-ink-400 uppercase">{t.track.openedOn}</dt><dd className="mt-0.5 text-ink-900">{formatDate(result.createdAt)}</dd></div>
                  <div><dt className="text-xs text-ink-400 uppercase">{t.track.updatedOn}</dt><dd className="mt-0.5 text-ink-900">{formatDate(result.updatedAt)}</dd></div>
                </dl>

                <p className="mt-6 text-[11px] font-medium tracking-[0.22em] text-ink-400 uppercase">{t.track.timelineTitle}</p>
                <ol className="mt-4 space-y-4">
                  {steps.map((step, index) => {
                    const done = index <= activeStep;
                    return (
                      <li key={step} className="flex items-start gap-3">
                        <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold", done ? "border-wine-600 bg-wine-600 text-cream-50" : "border-sand-400 bg-cream-50 text-ink-400")}>
                          {done ? <Check className="h-3.5 w-3.5" /> : index + 1}
                        </span>
                        <span className={cn("text-sm leading-relaxed", done ? "font-medium text-ink-900" : "text-ink-400")}>{step}</span>
                      </li>
                    );
                  })}
                </ol>

                <p className="mt-6 text-xs leading-relaxed text-ink-600">{result.email ? t.track.noteEmail : t.track.noteNoEmail}</p>
                <p className="mt-2 text-xs leading-relaxed text-ink-600">{t.track.noteRequest}</p>

                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  <a href={cabinet.whatsappHref} target="_blank" rel="noreferrer" className="btn flex-1 bg-whatsapp text-white hover:bg-success"><WhatsApp className="h-4.5 w-4.5" /> {t.track.ctaWhatsapp}</a>
                  <a href={cabinet.phoneHref} className="btn-outline flex-1"><Phone className="h-4 w-4" /> {t.track.ctaCall}</a>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-sand-400 bg-cream-100/60 p-8">
                <p className="font-serif text-2xl leading-snug font-semibold text-ink-900">{t.track.ctaTitle}</p>
                <p className="mt-3 text-sm leading-relaxed text-ink-600">{t.track.ctaText}</p>
                <dl className="mt-6 space-y-2 rounded-lg border border-sand-300 bg-white p-5 text-sm text-ink-600">
                  <div className="flex justify-between gap-4"><dt>{t.track.label}</dt><dd className="font-mono text-ink-900" dir="ltr">CMCB-XXXX-XXXX</dd></div>
                </dl>
                <div className="mt-5 flex flex-col gap-3 sm:flex-row">
                  <a href={cabinet.whatsappHref} target="_blank" rel="noreferrer" className="btn flex-1 bg-whatsapp text-white hover:bg-success"><WhatsApp className="h-4.5 w-4.5" /> {t.track.ctaWhatsapp}</a>
                  <a href={cabinet.phoneHref} className="btn-outline flex-1"><Phone className="h-4 w-4" /> {t.track.ctaCall}</a>
                </div>
              </div>
            )}
          </Reveal>
        </div>
      </section>
    </>
  );
}
