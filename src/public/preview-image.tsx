import { readFileSync } from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { PREVIEW_SIZE, type PreviewTexts } from "./preview";

/*
 * Draws the preview images. The fonts are those of the site (src/app/fonts.ts), as files of the repository since
 * the drawing does not read the format next/font serves; their licence is next to them.
 */

const body = readFileSync(path.join(process.cwd(), "assets/fonts/AtkinsonHyperlegibleNext-Regular.ttf"));
const display = readFileSync(path.join(process.cwd(), "assets/fonts/BigShoulders-Bold.ttf"));
const stencil = readFileSync(path.join(process.cwd(), "assets/fonts/BigShouldersStencil-Bold.ttf"));

const FONTS = [
  { name: "Body", data: body, weight: 400 as const, style: "normal" as const },
  { name: "Display", data: display, weight: 700 as const, style: "normal" as const },
  { name: "Stencil", data: stencil, weight: 700 as const, style: "normal" as const },
];

/** The colours of the site (src/app/globals.css): the chart blue of the icon as the ground, and the signal yellow. */
const COLORS = { ground: "#142a38", title: "#ffffff", text: "#e4edf1", muted: "#9db0ba", signal: "#f3c324" };

/** What the fonts do not have. For such a character the drawing would download a font, or an emoji, on the spot. */
const NOT_DRAWN =
  /[^\u0020-\u007e\u00a0-\u00ac\u00ae-\u0131\u0134-\u0148\u014a-\u017e\u0192\u0218-\u021b\u1e80-\u1e85\u1e9e\u1ea0-\u1ef9\u2010\u2012-\u2015\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u2044\u2070\u2074-\u2079\u2080-\u2089\u20ac\u2122\u2190-\u2193\u2212\u221e\u2248\u2260\u2264\u2265]/gu;

/** A text as it can be drawn: on one line, its letters composed, without the characters the fonts do not have. */
export function drawable(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\u2009\u202f]/g, "\u00a0")
    .replace(/\u2011/g, "\u2010")
    .replace(NOT_DRAWN, " ")
    .replace(/[^\S\u00a0]+/g, " ")
    .trim();
}

/** The size of a title, in pixels: the longest one, 200 characters, fits in the image at the last. */
export function titleSize(title: string): number {
  if (title.length <= 18) return 128;
  if (title.length <= 70) return 96;
  if (title.length <= 130) return 76;
  return 62;
}

const TITLE_LINE_HEIGHT = 1.08;

/** The most lines of a title of that size: what stays under the wordmark, above three lines of text if there is one. */
export function titleLines(size: number, withText: boolean): number {
  return Math.floor((withText ? 230 : 360) / (size * TITLE_LINE_HEIGHT));
}

/** The PNG of a preview image. */
export async function drawPreview(texts: PreviewTexts): Promise<Uint8Array> {
  const title = drawable(texts.title);
  const name = drawable(texts.name ?? "");
  const label = drawable(texts.label ?? "");
  const text = drawable(texts.text ?? "");
  const size = titleSize(title);

  const image = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 72px 64px",
          backgroundColor: COLORS.ground,
          color: COLORS.text,
          fontFamily: "Body",
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          {/* The V of the icon (src/app/icon.svg), without its tile. */}
          <svg width="72" height="55" viewBox="3 6 26 20">
            <path fill={COLORS.title} d="M3 6h7.5L16 17.58 17.7 14h7.5l-5.7 12h-7z" />
            <path fill={COLORS.signal} d="M21.5 6H29l-2.85 6h-7.5z" />
          </svg>
          <div style={{ marginLeft: 22, fontFamily: "Stencil", fontSize: 60, lineHeight: 1, color: COLORS.title }}>Vigie</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {name || label ? (
            <div style={{ display: "flex", alignItems: "center", marginBottom: 20, fontSize: 36, lineHeight: 1.2 }}>
              <svg width="34" height="20" viewBox="18.65 6 10.35 6">
                <path fill={COLORS.signal} d="M21.5 6H29l-2.85 6h-7.5z" />
              </svg>
              <div style={{ marginLeft: 16 }}>{name}</div>
              <div style={{ marginLeft: 16, color: COLORS.muted }}>{label}</div>
            </div>
          ) : null}
          {title ? (
            <div
              style={{
                display: "block",
                fontFamily: "Display",
                fontSize: size,
                lineHeight: TITLE_LINE_HEIGHT,
                lineClamp: titleLines(size, text !== ""),
                wordBreak: "break-word",
                color: COLORS.title,
              }}
            >
              {title}
            </div>
          ) : null}
          {text ? (
            <div style={{ display: "block", marginTop: 24, fontSize: 36, lineHeight: 1.35, lineClamp: 3 }}>{text}</div>
          ) : null}
        </div>
      </div>
    ),
    { ...PREVIEW_SIZE, fonts: FONTS },
  );
  return new Uint8Array(await image.arrayBuffer());
}
