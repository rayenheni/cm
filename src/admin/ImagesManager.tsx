import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "@/lib/api";
import { useAdminText, adminError } from "./useAdminText";
import { useSiteImages } from "@/components/SiteImages";
import { Check, Refresh, Trash } from "@/components/Icons";
import type { SiteImageKey, SiteImageMap } from "@/lib/api-types";

interface Slot { key: SiteImageKey; titleFr: string; titleEn: string; hintFr: string; hintEn: string; ratio: string; usedFr: string; usedEn: string }

const SLOTS: Slot[] = [
  { key: "portraitHome", titleFr: "Portrait — page d’accueil", titleEn: "Portrait — home page", hintFr: "Grande photo à droite du texte d’accueil. Format portrait conseillé (4:5), 1 400 px de large minimum.", hintEn: "Large photo beside the hero text. Portrait format recommended (4:5), at least 1,400 px wide.", ratio: "aspect-[4/5]", usedFr: "Accueil", usedEn: "Home" },
  { key: "portraitCabinet", titleFr: "Portrait — page Cabinet", titleEn: "Portrait — firm page", hintFr: "Photo de la page « Le Cabinet ». Même conseil de format : portrait 4:5.", hintEn: "Photo on the “The firm” page. Same guidance: portrait 4:5.", ratio: "aspect-[4/5]", usedFr: "Le Cabinet", usedEn: "The firm" },
  { key: "heroLibrary", titleFr: "Image — bibliothèque juridique", titleEn: "Image — law library", hintFr: "Illustration affichée sur l’accueil et l’en-tête des expertises. Format paysage (4:3).", hintEn: "Illustration on the home page and practice-area header. Landscape format (4:3).", ratio: "aspect-[4/3]", usedFr: "Accueil · Expertises", usedEn: "Home · Practice areas" },
  { key: "monogram", titleFr: "Monogramme / logo", titleEn: "Monogram / logo", hintFr: "Petit logo carré utilisé dans l’en-tête, le pied de page et l’administration. Format carré, fond transparent ou doré.", hintEn: "Small square logo used in the header, footer and admin. Square format, transparent or gold background.", ratio: "aspect-square", usedFr: "En-tête · pied de page · admin", usedEn: "Header · footer · admin" },
];

const MAX = 2 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function ImagesManager() {
  const a = useAdminText();
  const siteImages = useSiteImages();
  const [images, setImages] = useState<SiteImageMap | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<SiteImageKey | null>(null);
  const [draftAlt, setDraftAlt] = useState<Partial<Record<SiteImageKey, string>>>({});
  const [revision, setRevision] = useState(0);
  const fileInputs = useRef<Partial<Record<SiteImageKey, HTMLInputElement | null>>>({});

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    api<{ images: SiteImageMap }>("/site-images", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setImages(data.images);
        setDraftAlt(Object.fromEntries(Object.entries(data.images).map(([key, value]) => [key, value.alt])) as Partial<Record<SiteImageKey, string>>);
      })
      .catch((err) => { if (!controller.signal.aborted) setError(adminError(err)); });
    return () => controller.abort();
  }, [revision]);

  const save = async (key: SiteImageKey, url: string, alt: string) => {
    setBusy(key); setError(""); setNotice("");
    try {
      const result = await api<{ image: { url: string; alt: string } }>(`/admin/site-images/${key}`, { method: "PUT", body: { url, alt } });
      setImages((current) => current ? { ...current, [key]: { ...current[key], url: result.image.url, alt: result.image.alt } } : current);
      setDraftAlt((current) => ({ ...current, [key]: result.image.alt }));
      // The public site updates immediately, without a reload.
      siteImages.apply(key, result.image);
      setNotice(a("Image mise à jour. Le site public l’affiche déjà.", "Image updated. The public site already shows it."));
    } catch (err) { setError(adminError(err)); }
    finally { setBusy(null); }
  };

  const upload = async (key: SiteImageKey, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX || !ACCEPTED.includes(file.type)) {
      setError(a("Choisissez une image JPEG, PNG ou WebP de 2 Mo maximum.", "Choose a JPEG, PNG or WebP image no larger than 2 MB."));
      return;
    }
    setBusy(key); setError(""); setNotice("");
    try {
      const data = await readFile(file);
      const uploaded = await api<{ url: string }>("/admin/media", { method: "POST", body: { data } });
      await save(key, uploaded.url, draftAlt[key] ?? "");
    } catch (err) { setError(adminError(err)); setBusy(null); }
  };

  const reset = (key: SiteImageKey) => void save(key, "", draftAlt[key] ?? "");

  return (
    <div>
      <div className="mb-6">
        <h2 className="font-serif text-3xl font-semibold text-wine-800">{a("Images du site", "Site images")}</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-600">
          {a(
            "Remplacez les photos du cabinet sans intervention technique. Les images sont publiées immédiatement ; les anciennes restent accessibles par leur lien, ne téléversez rien de confidentiel.",
            "Replace the firm’s photos without technical help. Changes go live immediately; previous files remain reachable by their link, so never upload confidential material.",
          )}
        </p>
      </div>

      {error && <div role="alert" className="mb-5 rounded-lg border border-danger/25 bg-red-50 p-4 text-sm text-danger">{error} <button className="ml-2 underline" onClick={() => setRevision((n) => n + 1)}>{a("Actualiser", "Refresh")}</button></div>}
      {notice && <p role="status" className="mb-5 flex items-center gap-2 rounded-lg border border-success/25 bg-green-50 p-4 text-sm text-success"><Check className="h-4 w-4" /> {notice}</p>}

      <div className="grid gap-5 lg:grid-cols-2">
        {SLOTS.map((slot) => {
          const image = images?.[slot.key];
          const src = siteImages.url(slot.key);
          const custom = !!image?.url;
          return (
            <section key={slot.key} className="rounded-xl border border-sand-300 bg-white p-5 shadow-tile">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-serif text-xl font-semibold text-wine-800">{a(slot.titleFr, slot.titleEn)}</h3>
                  <p className="mt-1 text-xs text-ink-400">{a("Affiché dans : ", "Used in: ")}{a(slot.usedFr, slot.usedEn)}</p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${custom ? "bg-wine-600/10 text-wine-700" : "bg-cream-200 text-ink-600"}`}>
                  {custom ? a("Personnalisée", "Custom") : a("Par défaut", "Default")}
                </span>
              </div>

              <div className={`mt-4 overflow-hidden rounded-lg border border-sand-300 bg-cream-100 ${slot.ratio}`}>
                {images && <img src={src} alt="" className="h-full w-full object-cover" />}
              </div>

              <p className="mt-3 text-xs leading-relaxed text-ink-600">{a(slot.hintFr, slot.hintEn)}</p>

              <label htmlFor={`alt-${slot.key}`} className="field-label mt-4">{a("Description de l’image (accessibilité, SEO)", "Image description (accessibility, SEO)")}</label>
              <input
                id={`alt-${slot.key}`}
                className="field text-sm"
                maxLength={300}
                value={draftAlt[slot.key] ?? ""}
                onChange={(e) => setDraftAlt((current) => ({ ...current, [slot.key]: e.target.value }))}
                onBlur={(e) => { if (image && e.target.value !== image.alt) void save(slot.key, image.url, e.target.value); }}
                placeholder={a("Décrivez ce que montre l’image", "Describe what the image shows")}
              />

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <input
                  ref={(element) => { fileInputs.current[slot.key] = element; }}
                  id={`file-${slot.key}`}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => void upload(slot.key, e)}
                />
                <button type="button" className="btn-wine px-4! py-2! text-sm disabled:cursor-wait disabled:opacity-70" disabled={busy === slot.key} onClick={() => fileInputs.current[slot.key]?.click()}>
                  {busy === slot.key ? a("Envoi…", "Uploading…") : <><Refresh className="h-4 w-4" /> {custom ? a("Remplacer l’image", "Replace image") : a("Téléverser une image", "Upload an image")}</>}
                </button>
                {custom && (
                  <button type="button" className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-sand-300 px-3 py-2 text-xs font-medium text-ink-600 hover:border-wine-600/40 hover:text-wine-700" disabled={busy === slot.key} onClick={() => reset(slot.key)}>
                    <Trash className="h-3.5 w-3.5" /> {a("Revenir à l’image d’origine", "Restore original")}
                  </button>
                )}
              </div>
              <p className="mt-2 text-[11px] text-ink-400">{a("JPEG, PNG ou WebP · 2 Mo maximum.", "JPEG, PNG or WebP · 2 MB maximum.")}</p>
            </section>
          );
        })}
      </div>
    </div>
  );
}
