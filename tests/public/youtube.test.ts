import { describe, expect, it } from "vitest";
import { youtubeThumbnail, youtubeVideoId } from "@/public/youtube";

const ID = "Xva4ZI38yzI";

describe("youtubeVideoId", () => {
  it("reads the id of a watch link, with or without more parameters", () => {
    expect(youtubeVideoId(`https://www.youtube.com/watch?v=${ID}`)).toBe(ID);
    expect(youtubeVideoId(`https://www.youtube.com/watch?v=${ID}&t=30s`)).toBe(ID);
    expect(youtubeVideoId(`https://m.youtube.com/watch?feature=share&v=${ID}`)).toBe(ID);
  });

  it("reads the short links and the shorts", () => {
    expect(youtubeVideoId(`https://youtu.be/${ID}`)).toBe(ID);
    expect(youtubeVideoId(`https://youtu.be/${ID}?si=abc`)).toBe(ID);
    expect(youtubeVideoId(`https://www.youtube.com/shorts/${ID}`)).toBe(ID);
  });

  it("gives nothing for a link that is not a video of YouTube", () => {
    expect(youtubeVideoId("https://www.youtube.com/channel/UCUpquzY878NEaZm5bc7m2sQ")).toBeNull();
    expect(youtubeVideoId(`https://example.com/watch?v=${ID}`)).toBeNull();
    expect(youtubeVideoId(`https://notyoutube.com/watch?v=${ID}`)).toBeNull();
    expect(youtubeVideoId("https://www.youtube.com/watch?v=tooShort1")).toBeNull();
    expect(youtubeVideoId(`https://www.youtube.com/watch?v=${ID}"><script>`)).toBeNull();
    expect(youtubeVideoId("not a url")).toBeNull();
  });
});

describe("youtubeThumbnail", () => {
  it("points at the medium thumbnail of the video", () => {
    expect(youtubeThumbnail(ID)).toBe(`https://i.ytimg.com/vi/${ID}/mqdefault.jpg`);
  });
});
