import { fireEvent, render, screen } from "@testing-library/react";

import App from "./App";

describe("App", () => {
  test("renders the overview heading", () => {
    render(<App />);

    expect(screen.getByRole("heading", { level: 1, name: /overview/i })).toBeInTheDocument();
  });

  test("checking an item moves it from open to done", () => {
    render(<App />);

    expect(screen.getByText("2 open")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Write the onboarding checklist"));
    expect(screen.getByText("1 open")).toBeInTheDocument();
  });
});
