/** Transition picker harness (M4 T1-05): open `/#transitions`. The picker alone, with the choice it hands over printed below, so
 *  `tests/smoke/transitions.spec.ts` can drive it before the timeline wiring (lane A's data model) exists. Not linked from the UI. */
import { useState } from "react";
import { I18nProvider } from "../i18n";
import { TransitionPicker } from "./TransitionPicker";
import type { TransitionChoice } from "./model";

export function TransitionsHarness() {
  const [choice, setChoice] = useState<TransitionChoice | null>(null);
  return (
    <I18nProvider>
      <main style={{ maxInlineSize: 520, margin: "0 auto", color: "var(--fg)" }}>
        <TransitionPicker onChange={setChoice} />
        <pre data-testid="transition-choice" style={{ padding: 12, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{choice ? JSON.stringify(choice) : ""}</pre>
      </main>
    </I18nProvider>
  );
}
