import './LegalFooter.css';

export default function LegalFooter() {
  return (
    <div className="legal-footer">
      <div className="legal-footer-copyright">© 2026 Med101</div>
      <div className="legal-footer-tagline">Learn. Practice. Improve.</div>

      <div className="legal-footer-links">
        <a
          href="/about-us"
          target="_blank"
          rel="noopener noreferrer"
        >
          About Us
        </a>

        <span className="legal-footer-dot">·</span>

        <a
          href="/contact"
          target="_blank"
          rel="noopener noreferrer"
        >
          Contact Us
        </a>

        <span className="legal-footer-dot">·</span>

        <a
          href="/privacy-policy"
          target="_blank"
          rel="noopener noreferrer"
        >
          Privacy Policy
        </a>

        <span className="legal-footer-dot">·</span>

        <a
          href="/terms"
          target="_blank"
          rel="noopener noreferrer"
        >
          Terms &amp; Conditions
        </a>
      </div>

      <p className="recaptcha-note">
        This site is protected by reCAPTCHA and the Google{' '}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a> and{' '}
        <a href="https://policies.google.com/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> apply.
      </p>
    </div>
  );
}
