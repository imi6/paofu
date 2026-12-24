"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { FeedbackNotice, showFeedback } from "@/components/feedback-popup";
import { useSiteIcons } from "@/components/icon-provider";
import { ICON_ACCEPT, ICON_FILE_LIMIT, prepareIcon } from "@/components/prepare-icon";
import { Icon } from "@/components/portal-icons";
import { ICON_GROUPS, type IconKey } from "@/lib/icon-catalog";
import admin from "../admin.module.css";
import { saveIconAction } from "./icon-actions";
import { IconPreview } from "./icon-preview";
import styles from "./icon-settings.module.css";

type Selection = { key: IconKey; name: string; group: string };
type Preview = { image: File; url: string; ready: boolean };
const total = ICON_GROUPS.reduce((count, group) => count + group.items.length, 0);

export function IconSettings() {
  const { t } = useI18n();
  const icons = useSiteIcons();
  const heading = useId();
  const selector = useRef<HTMLSelectElement>(null);
  const [scope, setScope] = useState("featured");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Selection | null>(null);
  const [notice, setNotice] = useState("");
  const custom = Object.values(icons).filter(Boolean).length;
  const search = query.trim().toLowerCase();
  const terms = search.split(/\s+/);

  // Search across the catalog, returning to the previous group on clear.
  const groups = ICON_GROUPS.map((group, index) => {
    const items = group.items.filter((item) => {
      if (search) {
        const text = `${group.zh} ${group.en} ${item.zh} ${item.en} ${item.key} ${item.key.includes("brand") ? "品牌" : ""}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      }
      if (scope === "custom") return !!icons[item.key];
      if (scope === "featured") return index < 3; // Site identity, main navigation and tabs.
      return scope === "all" || scope === group.en;
    });
    return { ...group, items };
  }).filter((group) => group.items.length);
  const matches = groups.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <section className={admin.card} aria-labelledby={heading}>
      <div className={styles.toolbar}>
        <div>
          <div className={styles.heading}>
            <h2 id={heading}>{t("站点图标", "Site icons")}</h2>
            <span className={admin.countPill}>{t(`已自定义 ${custom} / ${total}`, `${custom} / ${total} custom`)}</span>
          </div>
          <p className={`${admin.muted} ${notice ? styles.success : ""}`} role="status">
            {notice || (search ? t(`找到 ${matches} 个图标`, `Matches: ${matches}`)
              : t("选择图标即可更换。部分标签默认只显示文字。", "Select an icon to edit it. Some tabs are text only by default."))}
          </p>
        </div>
        <div className={styles.filters}>
          <select ref={selector} className={admin.select} aria-label={t("图标分组", "Icon group")}
            value={search ? "matches" : scope}
            onChange={(event) => { setScope(event.target.value); setQuery(""); setNotice(""); }}>
            {search && <option value="matches" disabled>{t("全部搜索结果", "All search results")}</option>}
            <option value="featured">{t("标识、导航与标签", "Identity, nav & tabs")}</option>
            <option value="all">{t("全部图标", "All icons")} ({total})</option>
            <option value="custom">{t("已自定义", "Custom icons")} ({custom})</option>
            {ICON_GROUPS.map((group) => (
              <option key={group.en} value={group.en}>{t(group.zh, group.en)} ({group.items.length})</option>
            ))}
          </select>
          <input type="search" className={admin.input} value={query} autoComplete="off"
            placeholder={t("搜索全部图标", "Search all icons")} aria-label={t("搜索全部图标", "Search all icons")}
            onChange={(event) => { setQuery(event.target.value); setNotice(""); }} />
        </div>
      </div>
      <div className={styles.catalog} key={`${scope}:${search}`}>
        {groups.map((group) => {
          const title = t(group.zh, group.en);
          return (
            <div key={group.en} className={styles.group} role="group" aria-label={title}>
              <span className={styles.groupName}>{title}</span>
              <div className={styles.tiles}>
                {group.items.map((item) => {
                  const name = t(item.key === "favicon" ? `${item.zh} (Favicon)` : item.zh, item.en);
                  return (
                    <button key={item.key} className={styles.tile} type="button" aria-haspopup="dialog"
                      data-selected={editing?.key === item.key}
                      onClick={() => { setNotice(""); setEditing({ key: item.key, name, group: title }); }}>
                      <span className={styles.thumb} aria-hidden="true"><IconPreview iconKey={item.key} size={24} /></span>
                      <span>{name}{icons[item.key] && <small>{t("自定义", "Custom")}</small>}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {!matches && <div className={styles.empty}>
          {search ? t("没有匹配的图标，请换个关键词。", "No matching icons. Try another search.")
            : t("暂无自定义图标。", "No custom icons yet.")}
          <button type="button" className={admin.smallButton} onClick={() => {
            setQuery(""); setScope("all"); setNotice(""); selector.current?.focus();
          }}>{t("查看全部图标", "Show all icons")}</button>
        </div>}
      </div>
      {editing && <IconEditor selection={editing} onClose={(message) => {
        setEditing(null);
        setNotice(message);
        if (message) showFeedback({ tone: "success", message });
        if (message && !search && scope === "custom" && !icons[editing.key]) selector.current?.focus();
      }} />}
    </section>
  );
}

function IconEditor({ selection, onClose }: { selection: Selection; onClose: (notice: string) => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const { key, name, group } = selection;
  const current = useSiteIcons()[key] ?? "";
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const hint = useId();
  const [source, setSource] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reset, setReset] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();
  const busy = pending || saved;
  const preparing = !!source && !preview?.ready;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { if (saved && !pending) dialog.current?.close(); }, [saved, pending]);

  // Replacing a selection or closing the dialog invalidates any in-flight conversion.
  useEffect(() => {
    if (!source) return;
    let active = true;
    let url: string | undefined;
    prepareIcon(source).then((image) => {
      if (!active) return;
      url = URL.createObjectURL(image);
      setPreview({ image, url, ready: false });
    }).catch(() => {
      if (!active) return;
      setSource(null);
      setError(source.size > ICON_FILE_LIMIT ? t("图标文件不能超过 2 MiB。", "Choose a file no larger than 2 MiB.")
        : t("无法读取图标，请重新选择有效的图片。", "Could not read the icon. Choose a valid image."));
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, t]);

  function save() {
    if (busy) return;
    const data = new FormData();
    data.set("key", key);
    data.set("expectedUrl", current);
    if (reset && current) data.set("reset", "1");
    else if (preview?.ready) data.set("image", preview.image);
    else return;

    setError("");
    startTransition(async () => {
      try {
        const result = await saveIconAction(data);
        if (result.redirectTo) {
          const target = result.redirectTo;
          startTransition(() => router.replace(target));
        } else if (result.error) {
          setError(result.error);
        } else {
          startTransition(() => { setSaved(true); router.refresh(); });
        }
      } catch {
        setError(t("图标保存失败，请稍后重试。", "Could not save the icon. Try again later."));
      }
    });
  }

  return (
    <dialog ref={dialog} className={`pf-dialog ${styles.editor}`} aria-labelledby={title}
      onCancel={(event) => { if (busy) event.preventDefault(); }}
      onClose={() => onClose(!saved ? "" : reset ? t(`${name} 已恢复内置。`, `${name} reset to default.`)
        : t(`${name} 图标已保存。`, `${name} icon saved.`))}>
      <div className={styles.content}>
        <h2 id={title}>{group} · {name}</h2>
        <div className={styles.compare}>
          <div className={styles.sample} onErrorCapture={() => setLoadFailed(true)}>
            <IconPreview iconKey={key} size={56} />
            <span>{current ? t("当前 · 自定义", "Current · Custom") : t("当前 · 默认", "Current · Default")}</span>
          </div>
          <label className={`${styles.sample} ${styles.picker}`} aria-busy={preparing}>
            <input type="file" accept={ICON_ACCEPT} aria-describedby={hint} disabled={busy || reset}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file) return;
                setError(""); setPreview(null); setSource(file);
              }} />
            {preview ? (
              <img src={preview.url} alt={t("新图标预览", "New icon preview")} width={56} height={56}
                onLoad={() => setPreview({ ...preview, ready: true })}
                onError={() => {
                  setPreview(null); setSource(null);
                  setError(t("预览加载失败，请重新选择。", "Preview failed to load. Choose another image."));
                }} />
            ) : (
              <Icon name="upload" size={28} />
            )}
            <span>{source ? t("重新选择", "Choose another") : t("选择本地文件", "Choose file")}</span>
          </label>
        </div>
        <p id={hint} className={styles.hint} role="status">
          {reset ? t("确认后会移除自定义图标，原本只显示文字的位置将恢复为纯文字。",
            "This removes the custom icon. Text-only labels will return to plain text.")
            : preparing ? t("正在生成预览…", "Preparing preview…")
            : source ? t(`本地预览：${source.name}`, `Local preview: ${source.name}`)
            : "PNG / JPEG / WebP / ICO / SVG · ≤ 2 MiB"}
        </p>
        {loadFailed && <p className={styles.error} role="alert">{t("当前图标加载失败，仍可更换或恢复内置。", "Current icon unavailable. You can still replace or reset it.")}</p>}
        {error && <FeedbackNotice tone="error" message={error} />}
        <div className={styles.actions}>
          {current && !source && <button type="button" className={admin.smallButton} disabled={busy}
            aria-pressed={reset} onClick={() => { setError(""); setReset(!reset); }}>
            {t("恢复内置", "Restore default")}
          </button>}
          <button type="button" className={admin.buttonSecondary} disabled={busy} onClick={() => dialog.current?.close()}>
            {t("取消", "Cancel")}
          </button>
          <button type="button" className={admin.button} disabled={busy || (reset ? !current : !preview?.ready)}
            aria-busy={busy} onClick={save}>
            {busy ? t("保存中…", "Saving…") : reset ? t("确认恢复", "Confirm reset") : t("保存图标", "Save icon")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
