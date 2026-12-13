// Profil: Bild (mit Ausschnitt wählen), Farbe, Name und Passwort.
import { useEffect, useRef, useState } from "react";
import { act, del, put, toast } from "../../lib/api";
import { cropToJpeg, useProfile, type Profile } from "../../lib/profile";
import { avatarColor } from "../../lib/social";
import { Field, PageHead, Sheet, Spinner } from "../../components/ui";
import { Avatar } from "../../components/SocialBits";
import { IconCamera, IconTrash } from "../../components/Icons";

const VIEW = 260;

/** Ausschnitt wählen: ziehen zum Verschieben, Regler oder Mausrad zum Zoomen */
function Cropper({ file, onClose, onSaved }: { file: File; onClose: () => void; onSaved: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.onerror = () => {
      toast("Dieses Bild kann der Browser nicht öffnen. Versuch ein JPEG oder PNG.");
      close.current();
    };
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const geo = (z = zoom, o = off) => {
    if (!img) return null;
    const scale = (VIEW / Math.min(img.naturalWidth, img.naturalHeight)) * z;
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    const mx = (w - VIEW) / 2;
    const my = (h - VIEW) / 2;
    const x = Math.max(-mx, Math.min(mx, o.x));
    const y = Math.max(-my, Math.min(my, o.y));
    return { size: VIEW, scale, x: (VIEW - w) / 2 + x, y: (VIEW - h) / 2 + y, ox: x, oy: y };
  };

  useEffect(() => {
    const g = geo();
    const c = canvas.current;
    if (!g || !c || !img) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = VIEW * dpr;
    c.height = VIEW * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, VIEW, VIEW);
    ctx.drawImage(img, g.x, g.y, img.naturalWidth * g.scale, img.naturalHeight * g.scale);
  });

  const move = (dx: number, dy: number) => {
    const g = geo(zoom, { x: off.x + dx, y: off.y + dy });
    if (g) setOff({ x: g.ox, y: g.oy });
  };
  const setZ = (z: number) => {
    const nz = Math.max(1, Math.min(4, z));
    const g = geo(nz, { x: (off.x * nz) / zoom, y: (off.y * nz) / zoom });
    setZoom(nz);
    if (g) setOff({ x: g.ox, y: g.oy });
  };

  const save = async () => {
    const g = geo();
    if (!g || !img) return;
    setBusy(true);
    const data = cropToJpeg(img, g);
    const r = await act(() => put<Profile>("/profile/avatar", { data }), "Profilbild gespeichert");
    setBusy(false);
    if (r) onSaved();
  };

  return (
    <Sheet open onClose={onClose} title="Ausschnitt wählen">
      <div className="stack" style={{ gap: 14, alignItems: "center" }}>
        {!img ? (
          <Spinner />
        ) : (
          <>
            <div className="crop-frame" style={{ width: VIEW, height: VIEW }}>
              <canvas
                ref={canvas}
                style={{ width: VIEW, height: VIEW }}
                aria-label="Bildausschnitt, zum Verschieben ziehen"
                onPointerDown={(e) => {
                  drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (!d || d.id !== e.pointerId) return;
                  move(e.clientX - d.x, e.clientY - d.y);
                  drag.current = { id: d.id, x: e.clientX, y: e.clientY };
                }}
                onPointerUp={() => (drag.current = null)}
                onPointerCancel={() => (drag.current = null)}
                onWheel={(e) => setZ(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08))}
              />
              <div className="crop-ring" aria-hidden />
            </div>
            <label className="hstack small" style={{ width: VIEW, gap: 10 }}>
              <span className="muted">Zoom</span>
              <input type="range" className="grow" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZ(Number(e.target.value))} aria-label="Zoom" />
            </label>
            <div className="small muted center">Zum Verschieben ziehen. Im Kreis steht, was deine Freunde sehen.</div>
            <button className="btn primary block" disabled={busy} onClick={() => void save()}>
              Übernehmen
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}

function PictureCard({ p }: { p: Profile }) {
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) return toast("Bitte ein Bild auswählen.");
    if (f.size > 25 * 1024 * 1024) return toast("Das Bild ist sehr groß (über 25 MB). Nimm ein kleineres.");
    setFile(f);
  };
  return (
    <div className="card profile-card">
      <div className="profile-head">
        <button className="profile-pic" onClick={() => input.current?.click()} aria-label="Profilbild ändern">
          <Avatar person={p} size={96} />
          <span className="profile-cam" aria-hidden>
            <IconCamera />
          </span>
        </button>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="profile-name">{p.name}</div>
          <div className="small muted">{p.owner ? "Hauptkonto" : "Konto auf diesem Orbit"}</div>
          <div className="hstack mt" style={{ gap: 8 }}>
            <button className="btn small" onClick={() => input.current?.click()}>
              <IconCamera /> {p.avatar ? "Bild ändern" : "Bild wählen"}
            </button>
            {p.avatar && (
              <button className="btn small ghost" onClick={() => void act(() => del("/profile/avatar"), "Bild entfernt")}>
                <IconTrash /> Entfernen
              </button>
            )}
          </div>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="field-label small muted mt">Farbe {p.avatar ? "(wenn kein Bild da ist)" : "des Kreises"}</div>
      <div className="color-pick" role="radiogroup" aria-label="Farbe">
        {p.colors.map((c) => {
          const on = (p.color ?? avatarColor(p.id)) === c;
          return (
            <button
              key={c}
              role="radio"
              aria-checked={on}
              aria-label={`Farbe ${c}`}
              className={`swatch${on ? " on" : ""}`}
              style={{ background: c }}
              onClick={() => void act(() => put("/profile", { color: c }))}
            />
          );
        })}
      </div>
      <div className="small muted mt">Dein Bild sehen deine Freunde in Orbit, sonst niemand.</div>
      {file && <Cropper file={file} onClose={() => setFile(null)} onSaved={() => setFile(null)} />}
    </div>
  );
}

function NameCard({ p }: { p: Profile }) {
  const [name, setName] = useState(p.name);
  const changed = name.trim() !== p.name && name.trim().length > 0;
  const save = async () => {
    const r = await act(() => put<Profile>("/profile", { name }), "Name gespeichert");
    if (r && "name" in r) {
      // Anmeldename auf diesem Gerät mitziehen
      const saved = localStorage.getItem("orbit.loginName");
      if (saved && saved.trim().toLowerCase() === p.name.toLowerCase()) localStorage.setItem("orbit.loginName", r.name);
      setName(r.name);
    }
  };
  return (
    <div className="card">
      <div className="card-title">Name</div>
      <Field label="Anzeigename" hint={p.owner ? "So spricht dich das Briefing an und so sehen dich deine Freunde." : "So sehen dich deine Freunde. Mit diesem Namen meldest du dich auch an."}>
        <input className="input" value={name} maxLength={40} autoComplete="nickname" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && changed && void save()} />
      </Field>
      <button className="btn primary mt" disabled={!changed} onClick={() => void save()}>
        Speichern
      </button>
    </div>
  );
}

function PasswordCard({ p }: { p: Profile }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const mismatch = again.length > 0 && next !== again;
  const save = async () => {
    if (next.length < 8) return toast("Das neue Passwort braucht mindestens 8 Zeichen.");
    if (next !== again) return toast("Die beiden neuen Passwörter sind nicht gleich.");
    setBusy(true);
    const r = await act(() => put("/profile/password", { current, next }), "Passwort geändert. Andere Geräte sind abgemeldet.");
    setBusy(false);
    if (r) {
      setCurrent("");
      setNext("");
      setAgain("");
    }
  };
  const type = show ? "text" : "password";
  return (
    <div className="card">
      <div className="card-title">
        Passwort
        <button className="btn small ghost" onClick={() => setShow(!show)} aria-pressed={show}>
          {show ? "Verbergen" : "Anzeigen"}
        </button>
      </div>
      <form
        className="stack"
        style={{ gap: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {/* für Passwort-Manager: zu welchem Konto das Passwort gehört */}
        <input type="text" name="username" autoComplete="username" value={p.name} readOnly hidden />
        <Field label="Jetziges Passwort">
          <input className="input" type={type} value={current} autoComplete="current-password" onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="Neues Passwort" hint="Mindestens 8 Zeichen.">
          <input className="input" type={type} value={next} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Neues Passwort noch einmal" hint={mismatch ? "Stimmt nicht mit dem neuen Passwort überein." : undefined}>
          <input className="input" type={type} value={again} autoComplete="new-password" aria-invalid={mismatch} onChange={(e) => setAgain(e.target.value)} />
        </Field>
        <button className="btn primary" type="submit" disabled={busy || !current || !next || !again}>
          Passwort ändern
        </button>
      </form>
      <div className="small muted mt">
        Danach bist du auf allen anderen Geräten abgemeldet, hier bleibst du angemeldet.
        {p.envPassword &&
          (p.changedInApp
            ? " Dein Passwort hast du hier geändert, das aus der .env gilt nicht mehr. Vergessen? ORBIT_PASSWORD in der .env ändern und Orbit neu starten, dann gilt wieder das."
            : " Bisher gilt das Passwort aus der .env (ORBIT_PASSWORD). Änderst du es hier, gilt das neue, bis du ORBIT_PASSWORD in der .env änderst.")}
        {!p.owner && " Passwort vergessen? Wer den Server betreibt, kann es zurücksetzen."}
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { data: p } = useProfile();
  return (
    <>
      <PageHead title="Profil" sub="Bild, Name und Passwort" backTo="/mehr" />
      {!p ? (
        <Spinner />
      ) : (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="stack" style={{ gap: 14 }}>
            <PictureCard p={p} />
            <NameCard key={p.name} p={p} />
          </div>
          <PasswordCard p={p} />
        </div>
      )}
    </>
  );
}
