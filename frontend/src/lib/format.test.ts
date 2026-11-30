import { describe, expect, it } from "vitest";
import { projectFileName, savedAgo } from "./format";

describe("projectFileName", () => {
  it("takes the last segment of a POSIX or Windows path", () => {
    expect(projectFileName("/Users/a/Libri/romanzo.soniae")).toBe("romanzo.soniae");
    expect(projectFileName("C:\\Users\\a\\romanzo.soniae")).toBe("romanzo.soniae");
    expect(projectFileName("romanzo.soniae")).toBe("romanzo.soniae");
    expect(projectFileName("/p/dir/")).toBe("dir");
    expect(projectFileName("")).toBe("");
  });
});

describe("savedAgo", () => {
  it("counts seconds, minutes and hours", () => {
    expect(savedAgo(0)).toBe("0s fa");
    expect(savedAgo(59_999)).toBe("59s fa");
    expect(savedAgo(60_000)).toBe("1 min fa");
    expect(savedAgo(3_599_000)).toBe("59 min fa");
    expect(savedAgo(2 * 3_600_000)).toBe("2 h fa");
    expect(savedAgo(-5)).toBe("0s fa");
  });
});
