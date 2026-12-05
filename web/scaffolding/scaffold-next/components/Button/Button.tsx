import { cva, type VariantProps } from "class-variance-authority"
import { twMerge } from "tailwind-merge"

const button = cva(
  [
    "inline-flex",
    "items-center",
    "justify-center",
    "gap-2",
    "rounded-md",
    "border",
    "font-medium",
    "transition-colors",
    "focus-visible:outline-none",
    "focus-visible:ring-2",
    "focus-visible:ring-primary",
    "focus-visible:ring-offset-2",
    "focus-visible:ring-offset-background",
    "disabled:pointer-events-none",
    "disabled:opacity-50",
  ],
  {
    variants: {
      intent: {
        primary: ["border-transparent", "bg-primary", "text-primary-foreground", "hover:bg-primary/90"],
        secondary: ["border-border", "bg-transparent", "text-foreground", "hover:bg-muted"],
        danger: ["border-transparent", "bg-danger", "text-danger-foreground", "hover:bg-danger/90"],
      },
      size: {
        sm: ["h-9", "px-4", "text-sm"],
        lg: ["h-11", "px-6", "text-base"],
      },
    },
    defaultVariants: {
      intent: "primary",
      size: "lg",
    },
  }
)

type AnchorProps = { href: string } & React.AnchorHTMLAttributes<HTMLAnchorElement>
type NativeProps = { href?: undefined } & React.ButtonHTMLAttributes<HTMLButtonElement>

export type ButtonProps = VariantProps<typeof button> & (AnchorProps | NativeProps)

/** Renders an <a> when given an href, otherwise a <button type="button">. */
export function Button({ className, intent, size, ...props }: ButtonProps) {
  const classes = twMerge(button({ intent, size, className }))
  if (props.href !== undefined) {
    return <a className={classes} {...(props as AnchorProps)} />
  }
  return <button type="button" className={classes} {...(props as NativeProps)} />
}
