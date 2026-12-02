import Image from "next/image";
import { messages } from "@/lib/i18n/messages";
import Link from "next/link";

const productScreens = [
  { image: "/youplot/route-comparison.jpg", key: "compare", number: "01" },
  { image: "/youplot/plan-setup.jpg", key: "plan", number: "02" },
  { image: "/youplot/dashboard.jpg", key: "activity", number: "03" }
] as const;

// Renders the YouPlot product landing page.
export default function HomePage() {
  const copy = messages.en.home;

  return (
    <main className="home-page">
      <div className="home-shell">
        <header className="home-header">
          <Link className="home-brand" href="/" aria-label={copy.homeLabel}>
            <Image src="/youplot/app-icon.png" alt="" width={42} height={42} priority />
            <span>{copy.brand}</span>
          </Link>
          <nav className="home-nav" aria-label={copy.navigationLabel}>
            <a href="#how-it-works">{copy.navigationHowItWorks}</a>
            <Link className="home-nav-action" href="/go">{copy.navigationAction}</Link>
          </nav>
        </header>

        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-hero-copy">
            <p className="home-eyebrow">{copy.eyebrow}</p>
            <h1 id="home-title">
              <span>{copy.titleLead}</span>
              <span>{copy.titleEmphasis}</span>
            </h1>
            <p className="home-intro">{copy.description}</p>
            <div className="home-actions">
              <Link className="home-button home-button-primary" href="/go">{copy.broadcasterLink}</Link>
              <a className="home-text-link" href="#how-it-works">{copy.learnMore}</a>
            </div>
            <p className="home-note">{copy.platformNote}</p>
          </div>

          <div className="home-hero-art" aria-label={copy.heroImageLabel}>
            <div className="home-route-label home-route-label-start"><span>{copy.routeStart}</span></div>
            <div className="home-route-line" aria-hidden="true"><span /></div>
            <div className="home-route-label home-route-label-end"><span>{copy.routeEnd}</span></div>
            <div className="home-phone-frame">
              <Image
                src="/youplot/route-overview.jpg"
                alt={copy.heroImageAlt}
                fill
                priority
                sizes="(max-width: 720px) 220px, 280px"
              />
            </div>
            <p className="home-route-caption">{copy.routeCaption}</p>
          </div>
        </section>
      </div>

      <section className="home-principles" id="how-it-works" aria-labelledby="principles-title">
        <div className="home-shell">
          <div className="home-section-heading">
            <p className="home-eyebrow">{copy.systemEyebrow}</p>
            <h2 id="principles-title">{copy.systemTitle}</h2>
            <p>{copy.systemDescription}</p>
          </div>

          <div className="home-principle-grid">
            {copy.principles.map((principle) => (
              <article className="home-principle" key={principle.title}>
                <span className="home-principle-number">{principle.number}</span>
                <h3>{principle.title}</h3>
                <p>{principle.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="home-product" aria-labelledby="product-title">
        <div className="home-shell">
          <div className="home-product-heading">
            <p className="home-eyebrow">{copy.productEyebrow}</p>
            <h2 id="product-title">{copy.productTitle}</h2>
          </div>
          <div className="home-screen-grid">
            {productScreens.map((screen) => {
              const screenCopy = copy.screens[screen.key];
              return (
                <article className="home-screen-card" key={screen.key}>
                  <div className="home-screen-image">
                    <Image src={screen.image} alt={screenCopy.alt} fill sizes="(max-width: 720px) 100vw, 33vw" />
                  </div>
                  <div className="home-screen-copy">
                    <span>{screen.number}</span>
                    <h3>{screenCopy.title}</h3>
                    <p>{screenCopy.description}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="home-closing">
        <div className="home-shell home-closing-content">
          <Image src="/youplot/app-icon.png" alt="" width={64} height={64} />
          <div>
            <h2>{copy.closingTitle}</h2>
            <p>{copy.closingDescription}</p>
          </div>
          <Link className="home-button home-button-light" href="/go">{copy.closingAction}</Link>
        </div>
      </section>

      <footer className="home-footer">
        <div className="home-shell"><span>{copy.footer}</span><span>{copy.footerTagline}</span></div>
      </footer>
    </main>
  );
}
