import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProcessRow } from "./ProcessRow.js";

describe("ProcessRow hover group", () => {
  it("keeps the hover group on the header so nested rows do not share it", () => {
    const html = renderToStaticMarkup(
      createElement(
        ProcessRow,
        {
          icon: createElement("i"),
          title: "outer",
          open: true,
          expandable: true,
          onToggle: () => undefined,
        },
        createElement(ProcessRow, {
          icon: createElement("i"),
          title: "inner",
          open: false,
          expandable: true,
          onToggle: () => undefined,
        }),
      ),
    );

    // The outer wrapper must not be a hover group; otherwise hovering it makes
    // every nested row swap its icon for a chevron via group-hover/process.
    expect(html).toMatch(/^<div class="min-w-0"><div class="[^"]*group\/process/);
    expect(html.match(/group\/process/g)).toHaveLength(2);
  });
});
