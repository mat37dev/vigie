import { localized } from "@/inbox/format";
import type { PackConfig } from "@/packs/schema";
import { packQuestion } from "@/public/params";

/** The question of a pack, then its description, which is shown once when it already stands in for the question. */
export function PackQuestion({ config, locale }: { config: PackConfig; locale: string }) {
  return (
    <>
      <p data-pack-question className="m-0 text-[1.1875rem] leading-normal wrap-anywhere">
        {packQuestion(config, locale)}
      </p>
      {config.question ? (
        <p data-pack-description className="mt-2 mb-0 text-[0.9375rem] leading-normal text-muted wrap-anywhere">
          {localized(config.description, locale)}
        </p>
      ) : null}
    </>
  );
}
