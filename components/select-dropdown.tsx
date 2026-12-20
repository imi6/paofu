"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { SiteIcon } from "@/components/icon-provider";
import styles from "./select-dropdown.module.css";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectDropdownProps {
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
  maxWidth: number;
  placement: "bottom" | "top";
}

export function SelectDropdown({
  options,
  value,
  defaultValue,
  onChange,
  name,
  id,
  required = false,
  disabled = false,
  placeholder,
  ariaLabel,
  className,
  compact = false,
}: SelectDropdownProps) {
  const isControlled = value !== undefined;
  const [internal, setInternal] = useState(defaultValue ?? "");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!isControlled && defaultValue !== undefined) {
      setInternal(defaultValue);
    }
  }, [defaultValue, isControlled]);

  const currentValue = isControlled ? value : internal;
  const selectedIndex = options.findIndex(opt => opt.value === currentValue);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const displayText = selectedOption?.label ?? placeholder ?? "";
  const isPlaceholder = !selectedOption || (selectedOption.value === "" && !selectedOption.disabled);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const gap = 4;
    const spaceBelow = viewportH - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxWidth = Math.min(Math.max(rect.width, 220), viewportW - 16);
    const left = Math.max(8, Math.min(rect.left, viewportW - Math.max(rect.width, 160) - 8));

    setCoords(
      openUpward
        ? { bottom: viewportH - rect.top + gap, left, minWidth: rect.width, maxWidth, placement: "top" }
        : { top: rect.bottom + gap, left, minWidth: rect.width, maxWidth, placement: "bottom" },
    );
  }, []);

  const findNextEnabled = useCallback((start: number, step: 1 | -1) => {
    if (!options.length) return -1;
    let idx = start;
    for (let i = 0; i < options.length; i += 1) {
      idx = (idx + step + options.length) % options.length;
      if (!options[idx].disabled) return idx;
    }
    return -1;
  }, [options]);

  const openMenu = useCallback(() => {
    if (disabled || !options.length) return;
    const trigger = triggerRef.current;
    setPortalTarget(trigger?.closest("dialog") ?? document.body);
    const initial = selectedIndex >= 0 && !options[selectedIndex]?.disabled
      ? selectedIndex
      : findNextEnabled(-1, 1);
    setActiveIndex(initial);
    updatePosition();
    setOpen(true);
  }, [disabled, findNextEnabled, options, selectedIndex, updatePosition]);

  const closeMenu = useCallback((returnFocus = false) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const commitValue = useCallback((nextValue: string) => {
    if (!isControlled) setInternal(nextValue);
    onChange?.(nextValue);
    closeMenu(true);
  }, [closeMenu, isControlled, onChange]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      closeMenu(false);
    };
    const handleScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      updatePosition();
    };
    const handleResize = () => updatePosition();
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("keydown", handleKey);
    };
  }, [closeMenu, open, updatePosition]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const optionEl = menuRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    optionEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(prev => findNextEnabled(prev < 0 ? selectedIndex : prev, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(prev => findNextEnabled(prev < 0 ? (selectedIndex >= 0 ? selectedIndex : 0) : prev, -1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(findNextEnabled(-1, 1));
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(findNextEnabled(options.length, -1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const target = options[activeIndex];
      if (target && !target.disabled) commitValue(target.value);
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  }

  const menu = open && coords && portalTarget ? createPortal(
    <div
      ref={menuRef}
      id={listId}
      role="listbox"
      aria-label={ariaLabel}
      className={styles.menu}
      data-placement={coords.placement}
      style={{
        top: coords.top !== undefined ? `${coords.top}px` : undefined,
        bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
        left: `${coords.left}px`,
        minWidth: `${coords.minWidth}px`,
        maxWidth: `${coords.maxWidth}px`,
      }}
      onMouseDown={e => e.preventDefault()}
    >
      {options.map((option, index) => {
        const selected = option.value === currentValue;
        const active = index === activeIndex;
        return (
          <button
            key={`${option.value}::${index}`}
            type="button"
            role="option"
            data-index={index}
            data-active={active ? "true" : "false"}
            aria-selected={selected}
            disabled={option.disabled}
            className={styles.option}
            onMouseEnter={() => { if (!option.disabled) setActiveIndex(index); }}
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              if (!option.disabled) commitValue(option.value);
            }}
          >
            <span className={styles.optionLabel}>{option.label}</span>
            {selected && (
              <SiteIcon iconKey="check" size={14} className={styles.check}>
                <svg className={styles.check} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M3.5 8.4 6.6 11.4 12.6 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </SiteIcon>
            )}
          </button>
        );
      })}
    </div>,
    portalTarget,
  ) : null;

  return (
    <div className={`${styles.root} ${compact ? styles.compact : ""} ${className ?? ""}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        data-placeholder={isPlaceholder ? "true" : "false"}
        className={styles.trigger}
        onClick={e => {
          e.preventDefault();
          if (open) closeMenu(false);
          else openMenu();
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className={styles.value}>{displayText}</span>
        <SiteIcon iconKey="chevronDown" size={14} className={styles.chevron}>
          <svg className={styles.chevron} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </SiteIcon>
      </button>
      {name && (
        required ? (
          <input
            className={styles.srRequired}
            name={name}
            value={currentValue}
            required
            tabIndex={-1}
            aria-hidden="true"
            onChange={() => {}}
          />
        ) : (
          <input type="hidden" name={name} value={currentValue} />
        )
      )}
      {menu}
    </div>
  );
}
