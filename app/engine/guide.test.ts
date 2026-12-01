import { describe, expect, test } from "vitest";
import { EMPTY_DRAFT, answerMatters, defaultRates, draftFromParams, evaluate, headline, invoiceText, parkedIossRules, planCheck, starterRules, unblockingDispatch, type CheckInput, type Draft } from "./index";

const model = { rules: starterRules(), rates: defaultRates() };
const sale = (s: Partial<CheckInput>): CheckInput => ({ dispatch: "Netherlands", dest: "Germany", cust: "Germany", type: "B2B", vies: "unchecked", value: "low", vatNumber: "", ...s });
const draft = (d: Partial<Draft>): Draft => ({ ...EMPTY_DRAFT, ...d });

describe("which questions matter", () => {
  test("an empty check has no result and asks the basics", () => {
    const p = planCheck(EMPTY_DRAFT, model);
    expect(p.input).toBeNull();
    expect(p.missing).toEqual(["type", "dest", "dispatch"]);
  });

  test("a business with an EU VAT number isn't asked where it's based", () => {
    const p = planCheck(draft({ type: "B2B", vatNumber: "DE123456789", dest: "Germany", dispatch: "Netherlands" }), model);
    expect(p.vatCountry).toBe("Germany");
    expect(p.askCust).toBe(false);
    expect(p.input?.cust).toBe("Germany");
  });

  test("a business without a VAT number is asked where it's based, when that changes the answer", () => {
    const p = planCheck(draft({ type: "B2B", dest: "Germany", dispatch: "Netherlands" }), model);
    expect(p.askCust).toBe(true);
    expect(p.input?.cust).toBe("Germany"); // defaults to the delivery country
  });

  test("consumers are never asked where they're based", () => {
    expect(planCheck(draft({ type: "B2C", dest: "Germany", dispatch: "Netherlands" }), model).askCust).toBe(false);
  });

  test("the customer's location doesn't matter for UK deliveries", () => {
    expect(answerMatters(sale({ dest: "UK", cust: "UK" }), "cust", model)).toBe(false);
  });

  test("parcel value is only asked when a rule uses it", () => {
    const d = draft({ type: "B2C", dest: "Germany", dispatch: "UK" });
    expect(planCheck(d, model).askValue).toBe(false);
    const ioss = { ...model, rules: [...parkedIossRules(), ...model.rules] };
    const p = planCheck(d, ioss);
    expect(p.askValue).toBe(true);
    expect(p.missing).toEqual(["value"]);
  });

  test("link parameters fill in only valid answers", () => {
    const d = draftFromParams(new URLSearchParams("dispatch=UK&dest=France&cust=France&type=B2C&value=nonsense"));
    expect(d).toEqual(draft({ dispatch: "UK", dest: "France", type: "B2C" }));
  });
});

describe("fixing a blocked sale", () => {
  test("UK stock to an EU business: ship from the Netherlands instead", () => {
    const fix = unblockingDispatch(sale({ dispatch: "UK" }), model, ["UK", "Netherlands"]);
    expect(fix?.dispatch).toBe("Netherlands");
    expect(fix?.result.code).toBe("0% Intra-Community Supply");
  });

  test("German stock to a German consumer: the Netherlands, even with no warehouses set", () => {
    const fix = unblockingDispatch(sale({ dispatch: "Germany", type: "B2C" }), model, []);
    expect(fix?.dispatch).toBe("Netherlands");
  });

  test("no fix offered when the sale isn't blocked", () => {
    expect(unblockingDispatch(sale({}), model, ["UK", "Netherlands"])).toBeNull();
  });

  test("no fix when no warehouse avoids the block", () => {
    expect(unblockingDispatch(sale({ dispatch: "UK" }), model, ["UK"])).toBeNull();
  });
});

describe("plain answer", () => {
  test("headline names the company and the rate", () => {
    expect(headline(evaluate(sale({ vies: "valid" }), model))).toBe("Invoice from the Netherlands company at 0% VAT");
    expect(headline(evaluate(sale({ dispatch: "UK" }), model))).toBe("Don't invoice this sale as it stands");
  });

  test("invoice text has the company, VAT and wording", () => {
    const t = invoiceText(evaluate(sale({ vies: "valid" }), model));
    expect(t).toContain("Invoice from: Netherlands company");
    expect(t).toContain("VAT: 0% (0% Intra-Community Supply)");
    expect(t).toContain("Invoice wording: Zero-Rated Intra-Community Supply");
  });
});
