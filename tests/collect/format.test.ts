import { describe, expect, it } from "vitest";
import { formatFromMedia, formatFromUrl, isItemFormat, itemFormat } from "@/collect/format";

describe("formatFromUrl", () => {
  it.each([
    "https://www.youtube.com/watch?v=abc",
    "https://youtube.com/shorts/abc",
    "https://m.youtube.com/watch?v=abc",
    "https://youtu.be/abc",
    "https://vimeo.com/123",
    "https://www.dailymotion.com/video/x8",
    "https://www.twitch.tv/videos/1",
    "https://www.ted.com/talks/someone_on_design",
  ])("reads %s as a video", (url) => {
    expect(formatFromUrl(url)).toBe("video");
  });

  it.each([
    "https://podcasts.apple.com/fr/podcast/show/id1",
    "https://open.spotify.com/episode/abc",
    "https://open.spotify.com/show/abc",
    "https://podcast.ausha.co/show/episode",
    "https://overcast.fm/+abc",
    "https://www.deezer.com/fr/episode/1",
    "https://soundcloud.com/someone/episode-1",
    "https://show.buzzsprout.com/1/2",
  ])("reads %s as a podcast", (url) => {
    expect(formatFromUrl(url)).toBe("podcast");
  });

  it.each([
    "https://github.com/GouvernementFR/dsfr/releases/tag/v1.13.0",
    "https://github.com/owner/repo/releases",
    "https://gitlab.com/group/project/-/releases/v2",
    "https://www.figma.com/release-notes/?title=dev-mode",
    "https://example.com/docs/changelog",
    "https://example.com/CHANGELOG.md",
  ])("reads %s as a release", (url) => {
    expect(formatFromUrl(url)).toBe("release");
  });

  it.each([
    "https://css-tricks.com/a-post/",
    "https://open.spotify.com/playlist/abc",
    "https://soundcloud.com/someone",
    "https://github.com/owner/repo",
    "https://github.com/owner/repo/blob/main/docs/releases.md",
    "https://notyoutube.com/watch?v=1",
    "not a url",
  ])("says nothing of %s", (url) => {
    expect(formatFromUrl(url)).toBeNull();
  });
});

describe("formatFromMedia", () => {
  it("reads audio as a podcast and video as a video, by MIME type or Media RSS medium", () => {
    expect(formatFromMedia([{ type: "audio/mpeg" }])).toBe("podcast");
    expect(formatFromMedia([{ type: "video/mp4" }])).toBe("video");
    expect(formatFromMedia([{ medium: "video" }])).toBe("video");
    expect(formatFromMedia([{ medium: "audio", type: "application/octet-stream" }])).toBe("podcast");
  });

  it("prefers a video to an audio file, and ignores images and unknown types", () => {
    expect(formatFromMedia([{ type: "audio/mpeg" }, { type: "video/mp4" }])).toBe("video");
    expect(formatFromMedia([{ type: "image/jpeg" }, { medium: "image" }, {}])).toBeNull();
    expect(formatFromMedia([])).toBeNull();
  });
});

describe("itemFormat", () => {
  it("is an article by default", () => {
    expect(itemFormat("https://css-tricks.com/a-post/")).toBe("article");
  });

  it("trusts a video host over the attached media", () => {
    expect(itemFormat("https://www.youtube.com/watch?v=abc", [{ type: "audio/mpeg" }])).toBe("video");
  });

  it("takes the attached media over a release link", () => {
    expect(itemFormat("https://example.com/changelog/episode-3", [{ type: "audio/mpeg" }])).toBe("podcast");
    expect(itemFormat("https://example.com/changelog/episode-3")).toBe("release");
  });

  it("reads an episode page with an audio enclosure as a podcast", () => {
    expect(itemFormat("https://shoptalkshow.com/650/", [{ type: "audio/mpeg" }])).toBe("podcast");
  });
});

describe("isItemFormat", () => {
  it("accepts only the known formats", () => {
    expect(isItemFormat("video")).toBe(true);
    expect(isItemFormat("Video")).toBe(false);
    expect(isItemFormat("")).toBe(false);
    expect(isItemFormat(undefined)).toBe(false);
  });
});
