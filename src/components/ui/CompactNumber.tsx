"use client";

import { useState } from "react";

const exactFormatter = new Intl.NumberFormat("fr-FR");

function compactValue(value: number): string {
  const abs = Math.abs(value);
  if (abs < 1000) return exactFormatter.format(value);
  const units: [number, string][] = [
    [1_000_000_000, "B"],
    [1_000_000, "M"],
    [1_000, "K"],
  ];
  const [divisor, suffix] = units.find(([limit]) => abs >= limit) ?? [1, ""];
  const scaled = value / divisor;
  const rounded = Math.round(scaled * 10) / 10;
  const formatted = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1).replace(".", ",");
  return `${formatted}${suffix}`;
}

export function CompactNumber({ value, className }: { value: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const exact = exactFormatter.format(value);
  if (Math.abs(value) < 1000) return <span className={className}>{exact}</span>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: inline counter can sit inside a card link
    <span
      className={className}
      role="button"
      tabIndex={0}
      aria-label={`${exact}`}
      style={{ position: "relative", display: "inline-block", cursor: "help" }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setOpen((current) => !current);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          setOpen((current) => !current);
        } else if (event.key === "Escape") setOpen(false);
      }}
    >
      <span aria-hidden="true">{compactValue(value)}</span>
      {open ? (
        <span
          role="tooltip"
          style={{
            position: "absolute",
            zIndex: 20,
            bottom: "calc(100% + 6px)",
            left: "50%",
            transform: "translateX(-50%)",
            background: "#111",
            color: "#fff",
            padding: "4px 8px",
            borderRadius: 4,
            whiteSpace: "nowrap",
            fontSize: 12,
            fontWeight: 500,
            pointerEvents: "none",
          }}
        >
          {exact}
        </span>
      ) : null}
    </span>
  );
}
