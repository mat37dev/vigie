import Markdown, { type Components } from "react-markdown";

/*
 * The body of a digest or an article, written in Markdown by the members and shown on a public page. It is
 * rendered without raw HTML (dropped, never parsed), with a short list of elements, and its links lead to
 * http(s) addresses only: anything else, such as `javascript:`, becomes plain text. Images are left out, so a
 * text cannot load anything from elsewhere.
 */

/** The address of a link when it is absolute http or https, else an empty string, which renders no link. */
export function markdownLinkUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

const ALLOWED = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "a", "strong", "em", "blockquote", "code", "pre", "hr", "br"];

// The page title is the only h1: the headings of the body start one level down.
const heading2 = "mt-8 mb-2 text-[1.625rem]";
const heading3 = "mt-6 mb-2 text-[1.3125rem]";

const components: Components = {
  h1: ({ children }) => <h2 className={heading2}>{children}</h2>,
  h2: ({ children }) => <h2 className={heading2}>{children}</h2>,
  h3: ({ children }) => <h3 className={heading3}>{children}</h3>,
  h4: ({ children }) => <h4 className="mt-5 mb-1.5 font-sans text-base font-bold tracking-normal">{children}</h4>,
  h5: ({ children }) => <h4 className="mt-5 mb-1.5 font-sans text-base font-bold tracking-normal">{children}</h4>,
  h6: ({ children }) => <h4 className="mt-5 mb-1.5 font-sans text-base font-bold tracking-normal">{children}</h4>,
  p: ({ children }) => <p className="mt-0 mb-4">{children}</p>,
  ul: ({ children }) => <ul className="mt-0 mb-4 list-disc pl-6">{children}</ul>,
  ol: ({ children }) => <ol className="mt-0 mb-4 list-decimal pl-6">{children}</ol>,
  li: ({ children }) => <li className="mb-1.5">{children}</li>,
  blockquote: ({ children }) => <blockquote className="mx-0 mt-0 mb-4 border-l-4 border-line-strong pl-4 text-muted">{children}</blockquote>,
  pre: ({ children }) => <pre className="mt-0 mb-4 overflow-x-auto rounded-lg bg-chip p-3 text-[0.875rem]">{children}</pre>,
  code: ({ children }) => <code className="rounded bg-chip px-1 text-[0.9em]">{children}</code>,
  hr: () => <hr className="my-6 border-0 border-t border-line" />,
  a: ({ href, children }) =>
    href ? (
      <a href={href} rel="noopener noreferrer" className="wrap-anywhere">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
};

export function MarkdownText({ body, lang }: { body: string; lang?: string }) {
  return (
    <div data-markdown-body lang={lang} className="max-w-measure text-[1.0625rem] leading-relaxed wrap-anywhere">
      <Markdown
        skipHtml
        allowedElements={ALLOWED}
        unwrapDisallowed
        components={components}
        urlTransform={(url, key) => (key === "href" ? markdownLinkUrl(url) : "")}
      >
        {body}
      </Markdown>
    </div>
  );
}
