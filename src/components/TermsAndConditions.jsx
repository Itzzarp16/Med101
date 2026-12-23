import { LegalPageFrame, Section } from './LegalKit';
import usePremiumPaused from '../lib/usePremiumPaused';

// Public, no-auth route (see main.jsx) - needs to be reachable
// without signing in. Presentation lives in LegalKit/LegalPage.css; the
// terms text below is unchanged by the redesign.
const TOC = [
  { id: 'service', title: 'Description of Service' },
  { id: 'eligibility', title: 'Eligibility' },
  { id: 'account', title: 'Your Account' },
  { id: 'payments', title: 'Med101 Maxx Subscriptions & Payments' },
  { id: 'refunds', title: 'Cancellations & Refunds' },
  { id: 'timing', title: 'Questions & Answer Keys: No Guarantee on Timing' },
  { id: 'content', title: 'Content & Intellectual Property' },
  { id: 'use', title: 'Acceptable Use' },
  { id: 'warranties', title: 'Disclaimer of Warranties' },
  { id: 'liability', title: 'Limitation of Liability' },
  { id: 'termination', title: 'Termination' },
  { id: 'changes', title: 'Changes to These Terms' },
  { id: 'contact', title: 'Contact Us' },
];

export default function TermsAndConditions() {
  // While the admin's "Free for everyone" pause is on, the Med101 Maxx
  // payment and refund sections (and their TOC entries) are left out.
  const paused = usePremiumPaused();
  const toc = paused ? TOC.filter((t) => t.id !== 'payments' && t.id !== 'refunds') : TOC;
  const at = (id) => toc.findIndex((t) => t.id === id);
  return (
    <LegalPageFrame
      current="terms"
      eyebrow="Legal"
      title="Terms & Conditions"
      updated="23 December 2026"
      toc={toc}
    >
      <p className="lp-intro">
        These Terms &amp; Conditions ("Terms") govern your use of Med101
        (med101.space), a medical-education quiz and study platform for
        medical students. By creating an account or using Med101, you
        agree to these Terms.
      </p>

      <Section toc={toc} i={at('service')}>
    <p>
          Med101 provides subject-wise quiz banks, progress tracking, and
          related study tools for medical students. Med101 is a study aid
          only - it is not a substitute for your official curriculum,
          textbooks, or the guidance of your instructors, and is not
          medical advice.
        </p>
      </Section>

      <Section toc={toc} i={at('eligibility')}>
    <p>
          Med101 is intended for medical students and is not directed at
          children. You must be at least 18 years old, or the age of
          majority in your jurisdiction, to create an account.
        </p>
      </Section>

      <Section toc={toc} i={at('account')}>
    <ul>
          <li>You're responsible for the accuracy of the information you provide and for keeping your password secure.</li>
          <li>Each account is for one person's individual use. Med101 enforces a single active device/session per account.</li>
          <li>You're responsible for all activity that happens under your account.</li>
        </ul>
      </Section>

      {!paused && (
      <Section toc={toc} i={at('payments')}>
    <p>Med101 Maxx content/features are activated through a manual process, not an automatic payment gateway:</p>
        <ul>
          <li>You pay us directly via UPI, using the UPI ID/QR code shown in the app.</li>
          <li>You then submit the transaction ID (UTR), the name on the account you paid from, the amount, and a phone number, so we can verify the payment.</li>
          <li>Our admin team manually checks this against our own bank/UPI records. This isn't instant - please allow a reasonable time for review.</li>
          <li>Once approved, you'll receive a one-time activation code to redeem in the app, unlocking Med101 Maxx for the duration you paid for.</li>
          <li>Submitting inaccurate payment details, or a transaction ID that doesn't correspond to an actual payment to us, may result in rejection and, for repeated or deliberate attempts, account suspension.</li>
        </ul>
      </Section>
      )}

      {!paused && (
      <Section toc={toc} i={at('refunds')}>
    <ul>
          <li>Med101 Maxx is a one-time payment for a fixed duration, not an auto-renewing subscription - there's nothing to "cancel" in that sense.</li>
          <li>If you've submitted a payment that hasn't been approved yet and change your mind, contact us before approval and we'll refund it.</li>
          <li>Once a payment is approved and an activation code is issued, it's non-refundable, except where required by law.</li>
          <li>If you believe a payment was verified incorrectly, or you were charged in error, contact us at the email below and we'll look into it.</li>
        </ul>
      </Section>
      )}

      <Section toc={toc} i={at('timing')}>
    <p>
          We will try our best to provide the latest questions to everyone
          on time. However, if we don't get the correct answer key on time,
          we can't offer any guarantee.
        </p>
      </Section>

      <Section toc={toc} i={at('content')}>
        <p>
          The quiz questions and answer keys on Med101 come from college
          material and belong to the college or their original authors.
          Med101 does not claim ownership of them.
        </p>
        <p>
          <strong>About Med101 Maxx:</strong> we don&apos;t claim the questions are
          ours. The Maxx subscription fee goes only towards server, cloud and
          hosting costs, which are the Firebase Blaze plan and Vercel Pro.
        </p>
        <p>
          The Med101 name, design and software belong to Med101. Please use
          the material for your own study only, and do not redistribute,
          resell, republish or scrape it.
        </p>
        <p>
          If you own any material here and want it corrected or removed,
          please contact us.
        </p>
      </Section>

      <Section toc={toc} i={at('use')}>
    <p>You agree not to:</p>
        <ul>
          <li>Share your account/login with others</li>
          <li>Attempt to bypass the single-device/session restriction</li>
          <li>Attempt to gain unauthorized access to any part of Med101 or another user's data</li>
          <li>Scrape, copy, or redistribute the study material on Med101, which belongs to the college or its original authors</li>
          <li>Use Med101 in any way that disrupts the platform or other users</li>
          <li>Use a vulgar, abusive or offensive name or username</li>
        </ul>
        <p>
          <strong>Notice:</strong> any student who uses a vulgar name can be
          banned from the platform.
        </p>
      </Section>

      <Section toc={toc} i={at('warranties')}>
    <p>
          Med101 is provided "as is." We don't guarantee that content is
          error-free, complete, or sufficient on its own to pass any
          particular exam - it's a supplementary study tool, and your
          results depend on many factors outside our control.
        </p>
      </Section>

      <Section toc={toc} i={at('liability')}>
    <p>
          To the maximum extent permitted by law, Med101 is not liable for
          indirect, incidental, or consequential damages arising from your
          use of the platform, including academic outcomes.
        </p>
      </Section>

      <Section toc={toc} i={at('termination')}>
    <p>
          We may suspend or terminate an account that violates these
          Terms, including using a vulgar, abusive or offensive name or
          username, sharing login credentials or attempting to
          circumvent the single-device restriction.
        </p>
      </Section>

      <Section toc={toc} i={at('changes')}>
    <p>
          We may update these Terms from time to time. Changes will be
          posted on this page with an updated "Last updated" date.
        </p>
      </Section>

      <Section toc={toc} i={at('contact')}>
    <p>
          Questions about these Terms{paused ? '' : ', a payment,'} or your account can be
          sent to:{' '}
          <a href="mailto:support@med101.space">support@med101.space</a>
        </p>
      </Section>
    </LegalPageFrame>
  );
}
