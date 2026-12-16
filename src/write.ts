import { Effect, Schema as S } from "effect";
import { applyReviewed } from "@/application/reviewed.js";
import { failureResult } from "@/interfaces/result.js";
import { projectOptions } from "./projectOptions.js";
import type { RegpickOptions } from "./sdk/client.js";
import type { Writer } from "./sdk/project.js";
import { runProject } from "./project/runtime.js";
import { decode, reference } from "./project/contract.js";
export type { ProjectReceipt, UpdateReceipt, WriteConsent, Writer } from "./sdk/project.js";

const consentSchema = S.Struct({
  project: S.Literal(true),
  packages: S.Literals(["allow", "deny"]),
});

export function openWriter(options: RegpickOptions = {}): Writer {
  const context = projectOptions(options);
  return {
    apply: (referenceInput, consentInput) =>
      runProject(context, () => {
        const ref = decode(reference, structuredClone(referenceInput));
        const consent = decode(consentSchema, structuredClone(consentInput));
        return applyReviewed(context, ref, consent.packages).pipe(
          Effect.map((receipt) =>
            receipt.status === "packages_failed"
              ? { ...receipt, error: failureResult(receipt.error).error }
              : receipt,
          ),
        );
      }),
  };
}
