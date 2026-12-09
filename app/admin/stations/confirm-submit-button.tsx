"use client";

import type { ComponentProps } from "react";

interface ConfirmSubmitButtonProps extends Omit<ComponentProps<"button">, "type" | "onClick"> {
  confirmMessage: string;
}

export function ConfirmSubmitButton({ confirmMessage, ...buttonProps }: ConfirmSubmitButtonProps) {
  return (
    <button
      {...buttonProps}
      type="submit"
      onClick={(event) => {
        if (!window.confirm(confirmMessage)) event.preventDefault();
      }}
    />
  );
}
