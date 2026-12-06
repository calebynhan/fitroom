import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactElement } from 'react';
import { completeBody, estimate } from '../body/profile';
import { TRY_ON } from '../look/engine';
import { bodyOf, type Body } from '../photos/body';
import { POSE_TIP_TEXT, poseTips, type PosePerson, type PoseTip } from '../photos/poseCheck';
import { PHOTO_GUIDE, PHOTO_SLOTS, PhotoError, photoWarning, preparePhoto, type PhotoSlot, type PreparedPhoto } from '../photos/prepare';
import { useApp } from '../state/store';
import { SPACE_PAGE } from '../tryon/space';

/** The free try-on re-dresses the front (and side) photo; the face close-up only feeds the generator. */
const SLOTS: PhotoSlot[] = TRY_ON ? ['front', 'side'] : PHOTO_SLOTS;

/** Line drawings of the three poses we ask for. */
const GUIDE_ART: Record<PhotoSlot, ReactElement> = {
  front: (
    <svg viewBox="0 0 40 80" aria-hidden>
      <circle cx="20" cy="9" r="6" />
      <path d="M12 19h16l3 26M12 19l-3 26M14 19v22h12V19M15 41l-1 34M25 41l1 34M20 41v14" />
    </svg>
  ),
  side: (
    <svg viewBox="0 0 40 80" aria-hidden>
      <circle cx="20" cy="9" r="6" />
      <path d="M17 19h7l2 22-1 34M17 19l-2 22 3 34M20 22l1 22" />
    </svg>
  ),
  face: (
    <svg viewBox="0 0 40 80" aria-hidden>
      <path d="M26 22c-6-6-16-2-16 8 0 6 2 9 2 13 0 3-1 5-1 8h12c0-3 1-4 3-5l2-6 3-1-2-4 1-3c-1-4-2-7-4-10z" />
    </svg>
  ),
};

/** Before height and weight are typed: a middling man, so the pose can be judged at once (the tips follow the real numbers later). */
const TYPICAL: PosePerson = { heightCm: 175, ...estimate(175, 75) };

/**
 * What the pose in the front photo keeps the try-on from showing in the shopper's size (photos/poseCheck.ts), from the
 * landmarks found in the browser. Try-on engine only; not with Save-Data (the pose model is a 9 MB download).
 */
function usePoseTips(slot: PhotoSlot, photo: PreparedPhoto | null): PoseTip[] {
  const profile = useApp((s) => s.profile);
  const [found, setFound] = useState<{ photo: string; body: Body | null } | null>(null);
  const url = TRY_ON && slot === 'front' ? (photo?.dataUrl ?? null) : null;
  useEffect(() => {
    if (!url) return undefined;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData) return undefined;
    let current = true;
    void bodyOf(url).then((body) => {
      if (current) setFound({ photo: url, body });
    });
    return () => {
      current = false;
    };
  }, [url]);
  return useMemo(() => {
    if (!photo || !found || found.photo !== url) return [];
    return poseTips(found.body, photo.width, photo.height, completeBody(profile) ?? TYPICAL);
  }, [photo, found, url, profile]);
}

function PhotoTile({ slot }: { slot: PhotoSlot }) {
  const photo = useApp((s) => s.photos[slot]);
  const setPhoto = useApp((s) => s.setPhoto);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const guide = PHOTO_GUIDE[slot];
  const warning = photo ? photoWarning(slot, photo) : null;

  const accept = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setLoading(true);
    try {
      setPhoto(slot, await preparePhoto(file, slot));
    } catch (err: unknown) {
      if (err instanceof PhotoError) setError(err.message);
      else {
        console.error('[photos] could not prepare', slot, err);
        setError("Couldn't open that photo. Try a JPEG or PNG.");
      }
    } finally {
      setLoading(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void accept(e.dataTransfer.files[0]);
  };

  return (
    <div className="photo-tile">
      <button
        type="button"
        className={`photo-drop ${photo ? 'filled' : ''} ${over ? 'over' : ''}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        aria-label={`${photo ? 'Replace' : 'Add'} ${guide.label.toLowerCase()} photo: ${guide.hint}`}
        disabled={loading}
      >
        {photo ? <img src={photo.dataUrl} alt="" width={photo.width} height={photo.height} /> : GUIDE_ART[slot]}
        {!photo && <span className="photo-plus">{loading ? 'Reading…' : '+ Add'}</span>}
      </button>
      <div className="photo-label">
        <span>
          {guide.label}
          {TRY_ON && slot === 'side' && <span className="field-opt"> optional</span>}
        </span>
        {photo && (
          <button type="button" className="link-btn" onClick={() => setPhoto(slot, null)}>
            Remove
          </button>
        )}
      </div>
      <div className="photo-hint">{guide.hint}</div>
      {error && (
        <p className="msg error" role="alert">
          {error}
        </p>
      )}
      {!error && warning && (
        <p className="msg warn" role="status">
          {warning}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void accept(e.target.files?.[0]);
          e.target.value = ''; // picking the same file again still fires
        }}
      />
    </div>
  );
}

export function PhotoSection() {
  const front = useApp((s) => s.photos.front);
  const tips = usePoseTips('front', front);
  return (
    <section className="rail-section" id="you" aria-labelledby="you-title">
      <h2 className="eyebrow" id="you-title">
        Your photos
      </h2>
      <div className={`photo-tiles photo-tiles-${SLOTS.length}`}>
        {SLOTS.map((slot) => (
          <PhotoTile key={slot} slot={slot} />
        ))}
      </div>
      {tips.length > 0 && (
        <div className="pose-tips" role="status">
          <p>For your size to show in this photo:</p>
          <ul>
            {tips.map((tip) => (
              <li key={tip}>{POSE_TIP_TEXT[tip]}</li>
            ))}
          </ul>
        </div>
      )}
      {TRY_ON ? (
        <>
          <ul className="note tips">
            <li>Sharp and still: whole body, upright, hands at your sides (blurry hands get redrawn).</li>
            <li>Wear clothes that contrast with what you'll try: over dark jeans, dark pants barely show.</li>
            <li>Trousers full length with cuffs down, and a top that isn't cropped: the try-on copies the length of what you're wearing.</li>
            <li>No bag or straps: the try-on removes them.</li>
            <li>The side photo is tried on only when you ask, after the front: free GPU time is short (a few try-ons a day).</li>
          </ul>
          <p className="note">Your photo stays as it is (face, pose and background); only the clothes change.</p>
          <p className="note fine">
            Only photos of yourself. Just the part being dressed goes from this tab straight to the free{' '}
            <a href={SPACE_PAGE} target="_blank" rel="noreferrer">
              FASHN VTON try-on on Hugging Face
            </a>{' '}
            to make your shots. That public Space keeps uploads on its server for a while, outside FitRoom's control; FitRoom itself
            never stores your photos.
          </p>
        </>
      ) : (
        <>
          <p className="note">
            Plain wall, good light, fitted clothes, no sunglasses or hat. Take front and side in the same spot, upright, with your
            whole body filling the frame; arms a little away from your sides. Your face must be clear in the front photo: the
            shots keep it from there.
          </p>
          <p className="note fine">
            Only photos of yourself. They stay in this tab and go to OpenAI's image model only to make your shots; FitRoom never
            stores them.
          </p>
        </>
      )}
    </section>
  );
}
