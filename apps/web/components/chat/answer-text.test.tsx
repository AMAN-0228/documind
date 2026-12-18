import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnswerText } from "./answer-text.tsx";

const html = (text: string) => render(<AnswerText text={text} />).container.innerHTML;

describe("AnswerText", () => {
  it("renders bullet lists with bold text and citation badges", () => {
    const { container } = render(<AnswerText text={"Summary:\n\n* **Leakage:** 15 percent [S1].\n* Target: 12 percent [S1, S2]."} />);
    expect(container.querySelectorAll("ul > li")).toHaveLength(2);
    expect(container.querySelector("strong")?.textContent).toBe("Leakage:");
    expect([...container.querySelectorAll("span")].map((s) => s.textContent)).toEqual(["S1", "S1, S2"]);
    expect(container.querySelector("p")?.textContent).toBe("Summary:");
  });

  it("renders numbered lists", () => {
    const { container } = render(<AnswerText text={"1. First\n2. Second"} />);
    expect(container.querySelectorAll("ol > li")).toHaveLength(2);
  });

  it("never turns text into HTML", () => {
    const out = html('<img src=x onerror="alert(1)"> **<b>x</b>** [S1]');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;img");
  });

  it("keeps plain text and line breaks", () => {
    const { container } = render(<AnswerText text={"Line one\nline two"} />);
    expect(container.querySelectorAll("br")).toHaveLength(1);
    expect(container.textContent).toBe("Line oneline two");
  });
});
