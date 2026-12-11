import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

/* 見た目は styles.css の .btn と同じ値（DESIGN.md §3・§5）。
   押すと3px沈む硬い影、角丸12px、16px/700。色は CSS 変数を参照するので
   ライト／ダークの切替にもそのまま追従する */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-[var(--radius)] text-base leading-[1.65] font-bold whitespace-nowrap transition-[transform,box-shadow,background-color] duration-100 outline-none select-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-[var(--paper-2)] disabled:text-[var(--ink-faint)] disabled:shadow-[0_3px_0_var(--rule)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--blue)] text-white shadow-[0_3px_0_var(--blue-deep)] hover:bg-[var(--blue-hover)] active:translate-y-[3px] active:shadow-none",
        sub: "bg-[var(--blue-tint)] text-[var(--blue-ink)] shadow-[inset_0_0_0_1.5px_var(--blue),0_3px_0_rgba(30,64,175,0.55)] hover:bg-[var(--blue-pale)] active:translate-y-[3px] active:shadow-[inset_0_0_0_1.5px_var(--blue)]",
        ghost:
          "bg-[var(--paper-2)] text-[var(--ink-soft)] shadow-[0_3px_0_var(--rule-strong)] hover:bg-[var(--paper-2-hover)] hover:text-[var(--ink)] active:translate-y-[3px] active:shadow-none",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40",
        outline:
          "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-12 px-[22px] py-3",
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5",
        lg: "min-h-12 px-[26px] py-[15px]",
        icon: "size-11",
        "icon-xs": "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
