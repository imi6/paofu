"use client";

export function SelectAllStations({ className }: { className: string }) {
  return (
    <label className={className}>
      <input
        aria-label="选择所有可批量操作的号台"
        type="checkbox"
        onChange={(event) => {
          const checked = event.currentTarget.checked;
          document
            .querySelectorAll<HTMLInputElement>('input[name="ids"][form="bulk-form"]')
            .forEach((input) => {
              input.checked = checked;
            });
        }}
      />
      <span>全选</span>
    </label>
  );
}
