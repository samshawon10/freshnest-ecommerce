// @vitest-environment jsdom
import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { Input, ErrorState } from "../src/ui";
it("associates field errors and supports retry", () => {
  const retry = vi.fn();
  render(
    <>
      <Input label="Name" error="Required" />
      <ErrorState retry={retry}>Unavailable</ErrorState>
    </>,
  );
  const field = screen.getByLabelText(/Name/);
  expect(
    document.getElementById(field.getAttribute("aria-describedby")!)
      ?.textContent,
  ).toBe("Required");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
});
