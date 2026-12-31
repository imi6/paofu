import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalShell } from "@/components/portal-shell";
import { getPublicGuide } from "@/lib/guides";
import { getI18n } from "@/lib/i18n-server";
import { currentMember } from "@/lib/members";
import styles from "../guides.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { t }] = await Promise.all([params, getI18n()]);
  const guide = await getPublicGuide(id);
  return { title: guide ? `${guide.title} · ${t("平台图文教程", "Platform tutorials")}` : t("平台图文教程 · 跑付平台", "Platform tutorials · PaoFu") };
}

export default async function GuideDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { t }, member] = await Promise.all([params, getI18n(), currentMember()]);
  const guide = await getPublicGuide(id);
  if (!guide) notFound();

  return (
    <PortalShell member={member}>
      <div className={`${styles.page} ${styles.detail}`}>
        <nav className={styles.breadcrumb} aria-label={t("面包屑导航", "Breadcrumb")}>
          <Link href="/">{t("行情首页", "Status")}</Link>
          <span aria-hidden="true">/</span>
          <Link href="/tools/guides">{t("平台图文教程", "Platform tutorials")}</Link>
          <span aria-hidden="true">/</span>
          <span>{guide.title}</span>
        </nav>

        <section className={styles.hero}>
          <div className={styles.heroMeta}>
            <span className={styles.badge}>{guide.platform || t("通用", "General")}{guide.model ? ` · ${guide.model}` : ""}</span>
            {guide.stationName && (
              <span>
                {t("适用号台", "Platform")}：
                {guide.stationId ? <Link href={`/stations/${encodeURIComponent(guide.stationId)}`}>{guide.stationName}</Link> : guide.stationName}
              </span>
            )}
          </div>
          <h1>{guide.title}</h1>
          {guide.summary && <p>{guide.summary}</p>}
          <div className={styles.heroActions}>
            {guide.mode === "link" && guide.externalUrl ? (
              <a href={guide.externalUrl} target="_blank" rel="noopener noreferrer">{t("打开图文教程 ↗", "Open tutorial ↗")}</a>
            ) : null}
            <Link className={styles.secondary} href="/tools/guides">{t("全部教程", "All tutorials")}</Link>
          </div>
        </section>

        {guide.mode === "native" && (
          <>
            {guide.content && <article className={styles.content}>{guide.content}</article>}
            <div className={styles.steps}>
              {guide.steps.map((step, index) => (
                <article key={step.id} className={styles.step}>
                  <div className={styles.stepHead}>
                    <span className={styles.stepIndex}>{index + 1}</span>
                    <h2>{step.title || t(`第 ${index + 1} 步`, `Step ${index + 1}`)}</h2>
                  </div>
                  {step.body && <p>{step.body}</p>}
                  {step.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className={styles.stepImage} src={step.imageUrl} alt={step.title || t(`第 ${index + 1} 步`, `Step ${index + 1}`)} loading="lazy" />
                  )}
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </PortalShell>
  );
}
