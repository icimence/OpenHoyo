"use client";

import { motion } from "motion/react";
import { type ReactNode } from "react";
import { EASE_OUT } from "@/lib/ease";
import { cn } from "@/lib/utils";
import { useDonutChart } from "./context";
import type { PlacedSegment } from "./model";

export type DonutChartCenterProps = {
  /**
   * Custom content for the hole. Receives the focused segment, or null when
   * nothing is focused, and the total. Defaults to a value and caption.
   */
  children?: (segment: PlacedSegment | null, total: number) => ReactNode;
  /** Caption under the total when nothing is focused. */
  totalLabel?: ReactNode;
  className?: string;
};

export function DonutChartCenter({ children, totalLabel, className }: DonutChartCenterProps) {
  const { placed, active, total, formatValue, reduce, t } = useDonutChart();
  const segment = placed.find((item) => item.id === active) ?? null;
  const value = segment?.value ?? total;
  if (children) {
    return (
      <div aria-live="polite" className={cn("relative max-w-[56%]", className)}>
        {children(segment, total)}
      </div>
    );
  }

  return (
    <div aria-live="polite" className={cn("relative w-[64%]", className)}>
      {/* Swap both lines together so rapid focus changes never stack readouts. */}
      <motion.div
        key={segment?.id ?? "total"}
        initial={reduce ? false : { y: 2 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.14, ease: EASE_OUT }}
      >
        <p className="text-2xl font-medium tracking-tight tabular-nums">{formatValue(value)}</p>
        <p className="mt-1 flex items-center justify-center gap-1.5 whitespace-nowrap text-xs leading-4 text-muted-foreground">
          {segment ? (
            <>
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: segment.color }}
              />
              <span className="truncate">
                {segment.name} · {(segment.share * 100).toFixed(1)}%
              </span>
            </>
          ) : totalLabel === undefined ? (
            t("total")
          ) : (
            totalLabel
          )}
        </p>
      </motion.div>
    </div>
  );
}
