import { useTranslations } from "next-intl";

export default function HomePage() {
  const t = useTranslations("Home");

  return (
    <main className="main">
      <h1>{t("title")}</h1>
      <p>{t("description")}</p>
      <p>
        <a href="https://github.com/mat37dev/vigie">{t("repository")}</a>
      </p>
    </main>
  );
}
