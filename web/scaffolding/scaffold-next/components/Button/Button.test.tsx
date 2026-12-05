import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { Button } from "./Button"

describe("Button", () => {
  it("renders a link when given an href", () => {
    render(<Button href="/test">Click me</Button>)
    const link = screen.getByRole("link", { name: "Click me" })
    expect(link).toHaveAttribute("href", "/test")
    expect(link).toHaveClass("bg-primary")
  })

  it("renders a native button otherwise", () => {
    render(<Button disabled>Save</Button>)
    const button = screen.getByRole("button", { name: "Save" })
    expect(button).toHaveAttribute("type", "button")
    expect(button).toBeDisabled()
  })

  it("applies intent classes from the tokens", () => {
    render(
      <Button href="/test" intent="secondary">
        Secondary
      </Button>
    )
    const link = screen.getByRole("link", { name: "Secondary" })
    expect(link).toHaveClass("bg-transparent")
    expect(link).toHaveClass("text-foreground")
  })

  it("applies size classes", () => {
    render(
      <Button href="/test" size="sm">
        Small
      </Button>
    )
    const link = screen.getByRole("link", { name: "Small" })
    expect(link).toHaveClass("text-sm")
    expect(link).toHaveClass("h-9")
  })
})
