import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Composer } from "./composer.tsx";

describe("Composer", () => {
  it("sends on Enter and clears the box", async () => {
    const onSend = vi.fn(async () => true);
    render(<Composer busy={false} onSend={onSend} />);
    const box = screen.getByRole("textbox");
    await userEvent.type(box, "What changed?{Enter}");
    expect(onSend).toHaveBeenCalledWith("What changed?");
    expect((box as HTMLTextAreaElement).value).toBe("");
  });

  it("keeps the text and says why while an answer is streaming", async () => {
    const onSend = vi.fn(async () => true);
    render(<Composer busy onSend={onSend} />);
    const box = screen.getByRole("textbox");
    await userEvent.type(box, "Next question{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect((box as HTMLTextAreaElement).value).toBe("Next question");
    expect(screen.getByText(/send your next question when it finishes/)).toBeTruthy();
  });
});
