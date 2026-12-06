import { useAccount } from '../account/store';
import { TRY_ON } from '../look/engine';
import { SPACE_PAGE } from '../tryon/space';

/** The Plugin Directory listing, once there is one (VITE_CHATGPT_PLUGIN_URL, https only). */
export function chatgptPluginUrl(raw: string | undefined = import.meta.env.VITE_CHATGPT_PLUGIN_URL): string | null {
  const url = raw?.trim();
  return url && /^https:\/\/\S+$/.test(url) ? url : null;
}

/** How it works, what happens to your data, and whose work this stands on. */
export function AboutSection() {
  const chatgpt = chatgptPluginUrl();
  const paid = useAccount((s) => s.view?.billing === true);
  return (
    <section className="rail-section about" id="about" aria-labelledby="about-title">
      <h2 className="eyebrow" id="about-title">
        How it works
      </h2>
      <ol className="about-steps">
        <li>
          <strong>Your size.</strong> FitRoom checks the brand's size chart against your height, weight and any measurements you
          add, picks the size to buy, and says when it's a close call.
        </li>
        {TRY_ON ? (
          <li>
            <strong>The clothes on you.</strong> A free try-on model repaints only the clothes in your own photo; your face, body,
            pose and background stay yours.
          </li>
        ) : (
          <li>
            <strong>The clothes on you.</strong> Your photos become four shots (front, three-quarter, side, back) of you in the
            outfit, in the size you chose.
          </li>
        )}
        <li>
          <strong>The fit in numbers.</strong> {TRY_ON ? 'The photo shows the garment as the brand photographed it; the' : 'The'} fit
          card shows how your size sits: room at the chest or hips, where the hem lands, against one size either side.
        </li>
      </ol>
      {chatgpt && (
        <p className="note">
          <strong>In ChatGPT too.</strong> Ask ChatGPT what size to get, and FitRoom answers with the size and the fit card.{' '}
          <a href={chatgpt} target="_blank" rel="noreferrer">
            Use FitRoom in ChatGPT
          </a>
        </p>
      )}
      <p className="note">
        <strong>Your data.</strong> Photos stay in this tab and FitRoom never stores them. Measurements and saved outfits stay in
        this browser. Share links carry the outfit only. Page counts are anonymous, without cookies.
        {paid && ' Signing in with Google keeps your email and how many try-ons you have used and bought; payments are handled by Stripe.'}{' '}
        <a href="/privacy.html">Privacy policy</a>.
      </p>
      <p className="note fine">
        {TRY_ON && (
          <>
            Try-on by{' '}
            <a href={SPACE_PAGE} target="_blank" rel="noreferrer">
              FASHN VTON v1.5
            </a>{' '}
            (Apache-2.0) on Hugging Face's free GPUs, which allow a few try-ons a day per connection.{' '}
          </>
        )}
        Product names, photos and size charts belong to UNIQLO and the other brands whose links you paste
        {paid ? '' : ', used for a non-commercial demo'}; FitRoom isn't affiliated with any of them.
        Every item links to its page on the brand's site, e.g.{' '}
        <a href="https://www.uniqlo.com/us/en/" target="_blank" rel="noreferrer">
          uniqlo.com
        </a>
        .{' '}
        <a href="/terms.html">Terms</a>
      </p>
    </section>
  );
}
