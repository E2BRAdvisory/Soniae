import { describe, expect, it } from "vitest";
import { createParagraphWriter } from "./paragraphWriter";

function setup() {
  const host = document.createElement("div");
  return { host, w: createParagraphWriter(host) };
}

describe("createParagraphWriter", () => {
  it("keeps the streamed text exactly in textContent", () => {
    const { host, w } = setup();
    const full = "Uno.\n\nDue con\nriga.\n\n\nTre";
    for (let i = 1; i <= full.length; i++) w.write(full.slice(0, i));
    expect(host.textContent).toBe(full);
    expect(host.children).toHaveLength(3);
  });

  it("never touches a closed paragraph again", () => {
    const { host, w } = setup();
    w.write("Uno.\n\nDu");
    const first = host.children[0].firstChild as Text;
    const before = first.data;
    w.write("Uno.\n\nDue e ancora");
    w.write("Uno.\n\nDue e ancora\n\nTre");
    expect(host.children[0].firstChild).toBe(first);
    expect(first.data).toBe(before);
    expect(host.children).toHaveLength(3);
  });

  it("splits only when text follows the blank line", () => {
    const { host, w } = setup();
    w.write("Uno.\n\n");
    expect(host.children).toHaveLength(1);
    w.write("Uno.\n\n\n");
    expect(host.children).toHaveLength(1);
    w.write("Uno.\n\n\nD");
    expect(host.children).toHaveLength(2);
    expect(host.textContent).toBe("Uno.\n\n\nD");
  });

  it("starts over when a longer text does not continue the written one", () => {
    const { host, w } = setup();
    w.write("A\n\nB");
    const next = "Tutt'altro testo, più lungo\n\ncon due paragrafi";
    w.write(next);
    expect(host.textContent).toBe(next);
    expect(host.children).toHaveLength(2);
  });

  it("starts over when the text shrinks and empties on dispose", () => {
    const { host, w } = setup();
    w.write("Uno.\n\nDue");
    w.write("");
    expect(host.textContent).toBe("");
    w.write("Nuovo");
    expect(host.textContent).toBe("Nuovo");
    expect(host.children).toHaveLength(1);
    w.dispose();
    expect(host.children).toHaveLength(0);
  });
});
