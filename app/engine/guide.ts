// Helpers that guide someone through a check: which questions still need asking, what to do
// when a sale is blocked, and the plain-words summary of a result. Pure functions, like the engine.
import { checkVatFormat, evaluate, fmtPct, rulesUseValue } from "./engine";
import { DISPATCH_PLACES, ENTITY, PLACES, placeLabel, zoneOf } from "./places";
import type { CheckInput, Level, Model, ParcelValue, Result, SaleType, ViesState } from "./types";

/** What the checker has been told so far. An empty string means "not answered yet". */
export interface Draft {
  type: SaleType | "";
  vatNumber: string;
  vies: ViesState;
  dest: string;
  /** Where the customer is based, when it has to be asked. Empty = same as the delivery country. */
  cust: string;
  dispatch: string;
  value: ParcelValue | "";
}

export const EMPTY_DRAFT: Draft = { type: "", vatNumber: "", vies: "unchecked", dest: "", cust: "", dispatch: "", value: "" };

export type Question = "type" | "dest" | "cust" | "dispatch" | "value";

export interface Plan {
  /** Country the customer's VAT number belongs to, when it's in a valid format */
  vatCountry: string | null;
  /** Ask where the customer is based: only when it could change the answer and the VAT number doesn't tell us */
  askCust: boolean;
  /** Ask the parcel value: only when a rule looks at it and it could change the answer */
  askValue: boolean;
  /** Questions still to answer, in order */
  missing: Question[];
  /** The full sale, once everything needed is answered */
  input: CheckInput | null;
}

/** The parts of a result someone acts on. Two answers with the same key mean the same thing on the invoice. */
export function outcomeKey(r: Result): string {
  return JSON.stringify([r.code, r.rate, r.level, r.entity, r.invoice]);
}

/** Whether changing one answer, with everything else as it is, would change the result */
export function answerMatters(inp: CheckInput, field: "dispatch" | "cust" | "value", model: Model): boolean {
  if (field === "value" && !rulesUseValue(model.rules)) return false;
  const options: readonly string[] = field === "dispatch" ? DISPATCH_PLACES : field === "cust" ? PLACES : ["low", "high"];
  const seen = new Set<string>();
  for (const o of options) {
    seen.add(outcomeKey(evaluate({ ...inp, [field]: o } as CheckInput, model)));
    if (seen.size > 1) return true;
  }
  return false;
}

export function planCheck(d: Draft, model: Model): Plan {
  const fmt = d.type === "B2B" && d.vatNumber.trim() ? checkVatFormat(d.vatNumber) : null;
  const vatCountry = fmt && fmt.ok ? fmt.country : null;
  const missing: Question[] = [];
  if (!d.type) missing.push("type");
  if (!d.dest) missing.push("dest");

  // Sale so far, with stand-ins for answers we don't have yet, to test which questions matter
  const base: CheckInput = {
    type: d.type || "B2B",
    dest: d.dest,
    cust: vatCountry ?? (d.cust || d.dest),
    dispatch: d.dispatch || "Netherlands",
    vies: d.type === "B2B" ? d.vies : "unchecked",
    value: d.value || "low",
    vatNumber: d.vatNumber,
  };
  const known = !!d.type && !!d.dest;
  const askCust = known && d.type === "B2B" && !vatCountry && answerMatters(base, "cust", model);
  const askValue = known && answerMatters(base, "value", model);

  if (!d.dispatch) missing.push("dispatch");
  if (askValue && !d.value) missing.push("value");
  return { vatCountry, askCust, askValue, missing, input: missing.length ? null : base };
}

const LEVEL_RANK: Record<Level, number> = { ok: 0, warn: 1, block: 2 };

/**
 * When a sale is blocked, the ship-from choice that would let it go ahead, if there is one.
 * Tries the client's warehouses (or the UK and the Netherlands when none are set) and prefers
 * one that's ready to invoice over one that still needs a check.
 */
export function unblockingDispatch(inp: CheckInput, model: Model, warehouses: string[]): { dispatch: string; result: Result } | null {
  if (evaluate(inp, model).level !== "block") return null;
  const choices = warehouses.length ? warehouses : ["Netherlands", "UK"];
  let best: { dispatch: string; result: Result } | null = null;
  for (const c of choices) {
    if (c === inp.dispatch) continue;
    const result = evaluate({ ...inp, dispatch: c }, model);
    if (result.level === "block") continue;
    if (!best || LEVEL_RANK[result.level] < LEVEL_RANK[best.result.level]) best = { dispatch: c, result };
  }
  return best;
}

/** One line saying what to do */
export function headline(r: Result): string {
  if (r.level === "block") return r.rule ? "Don't invoice this sale as it stands" : "No rule covers this sale yet";
  if (r.entity && r.rate !== null) return `Invoice from the ${ENTITY[r.entity].short} at ${fmtPct(r.rate)} VAT`;
  if (r.rate !== null) return `Charge ${fmtPct(r.rate)} VAT`;
  return r.code;
}

/** Everything the invoice needs, as text to paste into an invoicing system */
export function invoiceText(r: Result): string {
  const lines: string[] = [];
  if (r.entity) lines.push(`Invoice from: ${ENTITY[r.entity].short} (${ENTITY[r.entity].text.replace(/^Use the /, "")})`);
  if (r.rate !== null) lines.push(`VAT: ${fmtPct(r.rate)} (${r.code})`);
  else lines.push(`Tax code: ${r.code}`);
  if (r.invoice) lines.push(`Invoice wording: ${r.invoice}`);
  return lines.join("\n");
}

/** Short description of a route, for shortcuts */
export function routeLabel(s: Pick<CheckInput, "dispatch" | "dest" | "cust" | "type">): string {
  const who = s.type === "B2B" ? "business" : "consumer";
  const custPart = s.cust && s.cust !== s.dest && zoneOf(s.cust) !== "ROW" ? `, customer in ${placeLabel(s.cust)}` : "";
  return `${placeLabel(s.dispatch)} → ${placeLabel(s.dest)} · ${who}${custPart}`;
}

/** A draft from link parameters (?dispatch=…&dest=…), keeping only valid answers. Everything else starts empty. */
export function draftFromParams(sp: URLSearchParams): Draft {
  const pick = (k: string, allowed: readonly string[]) => {
    const v = sp.get(k);
    return v && allowed.includes(v) ? v : "";
  };
  const dest = pick("dest", PLACES);
  const cust = pick("cust", PLACES);
  return {
    type: pick("type", ["B2B", "B2C"]) as Draft["type"],
    vatNumber: (sp.get("vat") ?? "").toUpperCase().slice(0, 20),
    vies: "unchecked",
    dest,
    cust: cust && cust !== dest ? cust : "",
    dispatch: pick("dispatch", DISPATCH_PLACES),
    value: pick("value", ["low", "high"]) as Draft["value"],
  };
}
