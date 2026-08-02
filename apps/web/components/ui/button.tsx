import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva("inline-flex h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#d7ff62]/70 disabled:pointer-events-none disabled:opacity-50", {
  variants: {
    variant: {
      primary: "bg-[#d7ff62] text-[#11130d] hover:bg-[#e1ff87]",
      secondary: "border border-[#30342a] bg-[#171914] text-[#eef1e8] hover:border-[#474d3c] hover:bg-[#1d2018]",
      ghost: "text-[#9ba193] hover:bg-[#191c16] hover:text-white",
      danger: "border border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20",
    },
    size: { default: "h-11 px-4", sm: "h-9 rounded-lg px-3 text-xs", lg: "h-12 px-5" },
  },
  defaultVariants: { variant: "primary", size: "default" },
});

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { asChild?: boolean; }
export function Button({ className, variant, size, asChild, ...props }: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

