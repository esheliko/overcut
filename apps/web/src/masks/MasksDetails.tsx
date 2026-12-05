import type { ReactNode } from "react";
import type { Clip } from "@app/engine-client";
import { useI18n } from "../i18n";
import { Section } from "../inspector/Inspector";
import { MasksSection } from "./MasksSection";

/** The Masks section of Details (M4 T2-02): registered with one line in `Inspector.tsx`. Closed until opened; a closed section renders nothing. */
export function MasksDetails({ clip }: { clip: Clip }): ReactNode {
  const { t } = useI18n();
  const n = clip.masks?.length ?? 0;
  return (
    <Section id="masks" title={n > 0 ? t("masks.titleN", { n: String(n) }) : t("masks.title")} testId="insp-masks" startClosed>
      <MasksSection clip={clip} />
    </Section>
  );
}
