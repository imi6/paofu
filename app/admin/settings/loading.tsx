import styles from "../admin.module.css";

export default function Loading() {
  return (
    <main className={styles.page} aria-busy="true" aria-live="polite">
      <div className={styles.shell}>
        <section className={styles.card}>
          <p className={styles.muted}>正在加载设置…</p>
        </section>
      </div>
    </main>
  );
}
