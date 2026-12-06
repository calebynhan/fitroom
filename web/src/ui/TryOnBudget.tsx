import { freeLine, useAccount } from '../account/store';
import { useLooks } from '../state/looks';
import { useApp } from '../state/store';
import { allowanceText, useAllowance } from '../tryon/allowance';
import { METERED } from '../tryon/space';
import { addSideView, canAddSide, passesNeeded, sidePasses, tryOnInput } from '../tryon/shoot';

export function AllowanceNote({ className = 'note' }: { className?: string }) {
  const allowance = useAllowance((s) => s.allowance);
  useLooks((s) => s.looks);
  const catalog = useApp((s) => s.catalog);
  const outfit = useApp((s) => s.outfit);
  const photos = useApp((s) => s.photos);
  const photoVersion = useApp((s) => s.photoVersion);
  const input = tryOnInput({ catalog, outfit, photos, photoVersion });
  if (!input.ready) return null;
  const note = METERED ? allowanceText(allowance, passesNeeded(input), Date.now()) : null;
  if (!note) return null;
  return <p className={`${className} allowance ${note.warn ? 'warn' : ''}`}>{note.text}</p>;
}

export function AddSideButton({ lookKey }: { lookKey: string }) {
  const busy = useLooks((s) => s.busy);
  const look = useLooks((s) => s.looks[lookKey]);
  const allowance = useAllowance((s) => s.allowance);
  if (!look || look.views.front.kind !== 'done' || !canAddSide(lookKey)) return null;
  const need = sidePasses(lookKey);
  const note = METERED ? allowanceText(allowance, need, Date.now()) : null;
  return (
    <div className="add-side">
      <button type="button" className="btn btn-outline" disabled={busy !== null} onClick={() => void addSideView(lookKey)}>
        Try Your Side Photo Too
      </button>
      {note && <p className={`note allowance ${note.warn ? 'warn' : ''}`}>{note.text}</p>}
    </div>
  );
}

export function CreditNote() {
  const view = useAccount((s) => s.view);
  useLooks((s) => s.looks);
  const catalog = useApp((s) => s.catalog);
  const outfit = useApp((s) => s.outfit);
  const photos = useApp((s) => s.photos);
  const photoVersion = useApp((s) => s.photoVersion);
  const input = tryOnInput({ catalog, outfit, photos, photoVersion });
  const user = view?.user;
  if (!view?.billing || !input.ready || passesNeeded(input) === 0) return null;
  if (!user) return <p className="note">Sign in to try it on. {freeLine(view.freeLooks)}</p>;
  if (user.left === null) return null;
  if (user.left === 0) return <p className="note allowance warn">No try-ons left: trying this one on asks you to buy more.</p>;
  const kind = user.credits > 0 ? '' : 'free ';
  if (user.left === 1) return <p className="note">Uses your last {kind}try-on.</p>;
  return (
    <p className="note">
      Uses 1 of your {user.left} {kind}try-ons.
    </p>
  );
}
