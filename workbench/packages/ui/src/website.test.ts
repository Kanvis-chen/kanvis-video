import { describe, expect, it } from "vitest";

import {
  KANVIS_COURSE_URL,
  KANVIS_ENTERPRISE_URL,
  KANVIS_HOMEPAGE_URL,
  KANVIS_PERSONAL_SYSTEM_URL,
  KANVIS_WORKFLOWS_URL,
} from "./website";

describe("Kanvis website integration", () => {
  it("uses the public GitHub Pages homepage", () => {
    expect(new URL(KANVIS_HOMEPAGE_URL).origin).toBe("https://kanvis-chen.github.io");
  });

  it("routes each workbench audience with distinct attribution", () => {
    const courseUrl = new URL(KANVIS_COURSE_URL);
    const routedUrls = [
      KANVIS_WORKFLOWS_URL,
      KANVIS_COURSE_URL,
      KANVIS_PERSONAL_SYSTEM_URL,
      KANVIS_ENTERPRISE_URL,
    ].map((value) => new URL(value));

    expect(courseUrl.pathname).toBe("/kanvis-homepage/course.html");
    expect(courseUrl.searchParams.get("utm_campaign")).toBe("course_980");
    expect(new URL(KANVIS_PERSONAL_SYSTEM_URL).hash).toBe("#services");
    expect(new URL(KANVIS_ENTERPRISE_URL).hash).toBe("#services");
    expect(routedUrls.every((url) => url.searchParams.get("utm_source") === "kanvis_studio")).toBe(true);
    expect(new Set(routedUrls.map((url) => url.searchParams.get("utm_content"))).size).toBe(routedUrls.length);
  });
});
