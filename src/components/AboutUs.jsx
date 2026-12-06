import { LegalPageFrame, Block } from './LegalKit';

// Public, no-auth route (see main.jsx) - needs to be reachable
// without signing in.
// "Made by" credit: deliberately has no photo, real name or social handle.
function MadeBy() {
  return (
    <div className="lp-person lp-anon">
      <div className="lp-anon-avatar" aria-hidden="true">
        <svg viewBox="0 0 64 64" fill="none">
          <path d="M32 8c-9 0-15 7-15 15 0 4 1 7 3 10-7 3-12 9-12 20h48c0-11-5-17-12-20 2-3 3-6 3-10 0-8-6-15-15-15Z" fill="currentColor" opacity="0.55" />
          <ellipse cx="32" cy="26" rx="9" ry="10" fill="var(--surface2)" />
          <text x="32" y="32" textAnchor="middle" fontSize="15" fontWeight="700" fill="currentColor">?</text>
        </svg>
      </div>
      <div>
        <div className="lp-role">Made by</div>
        <h3 className="lp-name">Citamin</h3>
      </div>
    </div>
  );
}

export default function AboutUs() {
  return (
    <LegalPageFrame
      current="about"
      eyebrow="Med101"
      title="About Us"
      lead="Learn. Practice. Improve."
    >
      <MadeBy />

      <Block title="Our Journey">
        <p className="lp-quote">
          It all started with a simple thought: <strong>why not create a
          system where we can all practice the questions we have learned?</strong>
        </p>
        <p style={{ marginTop: 14 }}>
          Med101 was created with the aim of giving you a simple place to{' '}
          <strong>practice MCQs, revise important concepts, and test your
          knowledge regularly.</strong>
        </p>
      </Block>

      <Block title="Our Aim &amp; Mission">
        <p>
          Our aim and mission are simple: <strong>to help you learn, practice,
          and improve.</strong>
        </p>
        <p>
          We believe that <strong>consistent practice can make a real
          difference in all of us.</strong>
        </p>
      </Block>

      <Block title="We Are Human. We Make Mistakes.">
        <p>
          We're not superhuman, and <strong>we make mistakes too.</strong>
        </p>
        <p>
          Although we try our best to keep the information on Med101 accurate,
          errors can sometimes happen.
        </p>
        <p>
          If you find a mistake, incorrect answer, outdated information, or
          anything that needs correction, <strong>please let us know.</strong>
        </p>
        <p>Your feedback helps us make Med101 better for everyone.</p>
      </Block>

      <Block title="Have Any Questions?">
        <p>
          Have a question, suggestion, or found something that needs our
          attention? <strong>Don't hesitate to reach out.</strong>
        </p>
        <p>
          We're always happy to hear from you and improve Med101 together with
          the community.
        </p>
        <div className="lp-actions">
          <a className="lp-btn" href="/contact">Contact us</a>
        </div>
      </Block>
    </LegalPageFrame>
  );
}
