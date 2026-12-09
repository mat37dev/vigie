import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";

// The six steps of the watch cycle, in order. The last one leads back to the first.
const STEPS = ["define", "sources", "collect", "qualify", "publish", "readjust"] as const;

export default function HomePage() {
  const t = useTranslations("Home");
  const locale = useLocale();

  return (
    <main className="home">
      <section className="hero">
        <h1 className="hero-title">{t("title")}</h1>
        <p className="hero-lede">{t("description")}</p>
        <p className="hero-actions">
          <Link href={`/${locale}/login`} className="button button-primary">
            {t("signIn")}
          </Link>
          <a href="https://github.com/mat37dev/vigie" className="button">
            {t("repository")}
          </a>
        </p>
      </section>

      <section className="cycle" aria-labelledby="cycle-title">
        <h2 id="cycle-title">{t("cycleTitle")}</h2>
        <p className="cycle-intro">{t("cycleIntro")}</p>
        <ol className="cycle-steps">
          {STEPS.map((step) => (
            <li key={step} className="cycle-step">
              <h3>{t(`steps.${step}.name`)}</h3>
              <p>{t(`steps.${step}.text`)}</p>
            </li>
          ))}
        </ol>
        <p className="cycle-loop">{t("cycleLoop")}</p>
      </section>
    </main>
  );
}
