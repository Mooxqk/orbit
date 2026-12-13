// Eigenes Profil als Zeile (Einstellungen, Menü am Handy) oder kompakt (Seitenleiste am Laptop).
import { Link } from "../lib/router";
import { useProfile } from "../lib/profile";
import { Avatar } from "./SocialBits";
import { IconChevron } from "./Icons";

export function ProfileLink({ compact = false, active = false, onClick }: { compact?: boolean; active?: boolean; onClick?: () => void }) {
  const { data: p } = useProfile();
  if (!p) return null;
  if (compact)
    return (
      <Link to="/mehr/profil" className={`side-profile${active ? " active" : ""}`} onClick={onClick} aria-label={`Profil von ${p.name}`}>
        <Avatar person={p} size={24} />
        <span className="grow">{p.name}</span>
      </Link>
    );
  return (
    <Link to="/mehr/profil" className="row tap profile-row" onClick={onClick}>
      <Avatar person={p} size={44} />
      <div className="grow">
        <div className="title">{p.name}</div>
        <div className="meta">Profil: Bild, Name, Passwort</div>
      </div>
      <IconChevron className="chev" />
    </Link>
  );
}
