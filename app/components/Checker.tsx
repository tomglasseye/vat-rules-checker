// The sale checker: a few questions on the left, the answer on the right.
// Only questions that can change the answer are asked. Results are worked out in the browser as
// you go; saving re-checks on the server.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useFetcher } from "react-router";
import {
  ENTITY, EU_NAMES, LEVEL_LABEL, checkVatFormat, evaluate, headline, inputNotes, invoiceText, placeLabel, planCheck,
  routeLabel, unblockingDispatch,
  type CheckInput, type Draft, type Question as QuestionKey, type Rates, type Result, type Rule, type SaleType,
} from "~/engine";
import { Button, BoxNo, Chip, IconBlock, IconChevronRight, IconOk, IconWarn, LevelIcon, Notes, Seg, StatusBar, cx } from "./ui";

export interface ViesInfo {
  id: string;
  number: string;
  country: string;
  state: "valid" | "invalid" | "unavailable";
  code?: string;
  name?: string;
  address?: string;
  requestIdentifier?: string;
  at: string;
}

type VatUi = { status: "idle" } | { status: "checking" } | { status: "error"; message: string } | { status: "done"; info: ViesInfo };

/** "the Netherlands", "the UK", "France": for use in a sentence */
const inPlace = (p: string) => (p === "UK" ? "the UK" : p === "Netherlands" || p === "Czech Republic" ? `the ${p}` : placeLabel(p));

export type Shortcut = Pick<CheckInput, "dispatch" | "dest" | "cust" | "type">;

const MISSING_LABEL: Record<QuestionKey, string> = {
  type: "Who the customer is",
  dest: "Where the goods are going",
  cust: "Where the customer is based",
  dispatch: "Where they ship from",
  value: "The parcel value",
};

function Question({ n, label, htmlFor, labelId, hint, children }: { n: number; label: string; htmlFor?: string; labelId?: string; hint?: ReactNode; children: ReactNode }) {
  const Lab = htmlFor ? "label" : "span";
  return (
    <div className="grid min-w-0 gap-2.5 border-t border-line px-5 pt-4 pb-5">
      <Lab {...(htmlFor ? { htmlFor } : {})} id={labelId} className="flex items-center gap-2 text-[14px] font-medium text-head">
        <BoxNo n={n} />
        {label}
      </Lab>
      {children}
      {hint ? <p className="text-[12.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

function PlaceSelect({ id, value, onChange, dispatch, emptyLabel = "Choose a country", emptyPickable, labelledBy }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  dispatch?: boolean;
  emptyLabel?: string;
  /** The empty option is a real choice (e.g. "Same country"), not a prompt */
  emptyPickable?: boolean;
  labelledBy?: string;
}) {
  return (
    <select id={id} aria-labelledby={labelledBy} value={value} onChange={(e) => onChange(e.target.value)} className="field-control">
      <option value="" disabled={!emptyPickable}>{emptyLabel}</option>
      {dispatch ? <option value="UK">United Kingdom</option> : null}
      <optgroup label="EU">
        {EU_NAMES.map((n) => (
          <option key={n} value={n}>{n}</option>
        ))}
      </optgroup>
      {!dispatch ? (
        <optgroup label="Outside the EU">
          <option value="UK">United Kingdom</option>
          <option value="ROW">Rest of world</option>
        </optgroup>
      ) : null}
    </select>
  );
}

/** The client's warehouses as buttons, with "Somewhere else" for any other country */
function ShipsFrom({ value, warehouses, onChange }: { value: string; warehouses: string[]; onChange: (v: string) => void }) {
  const [other, setOther] = useState(() => !!value && !warehouses.includes(value));
  useEffect(() => {
    if (warehouses.includes(value)) setOther(false);
    else if (value) setOther(true);
  }, [value, warehouses]);
  if (!warehouses.length) return <PlaceSelect id="dispatch" labelledBy="lab-dispatch" dispatch value={value} onChange={onChange} />;
  return (
    <>
      <Seg<string>
        name="dispatch"
        labelledBy="lab-dispatch"
        value={other ? "__other" : value}
        options={[...warehouses.map((w) => ({ value: w, label: placeLabel(w) })), { value: "__other", label: "Somewhere else" }]}
        onChange={(v) => {
          if (v === "__other") {
            setOther(true);
            onChange("");
          } else {
            setOther(false);
            onChange(v);
          }
        }}
      />
      {other ? <PlaceSelect id="dispatch" labelledBy="lab-dispatch" dispatch value={value} onChange={onChange} emptyLabel="Choose where it ships from" /> : null}
    </>
  );
}

function VatStatus({ vat, number }: { vat: VatUi; number: string }) {
  if (vat.status === "error") return <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-warn"><IconWarn />{vat.message}</span>;
  if (vat.status === "checking") return <span className="text-[13px] font-semibold">Checking with VIES…</span>;
  if (vat.status === "idle") {
    const fmt = number.trim() ? checkVatFormat(number) : null;
    return (
      <p className="text-[12.5px] text-muted">
        {!fmt
          ? "It's checked with VIES as soon as you enter it. Leave it blank if they don't have one."
          : fmt.ok
            ? `Registered in ${placeLabel(fmt.country)}. Checking with VIES…`
            : number.trim().length >= 4 ? fmt.reason : "Keep typing…"}
      </p>
    );
  }
  const { info } = vat;
  const t = new Date(info.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const head = {
    valid: <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ok"><IconOk />Valid · {info.number} checked at {t}</span>,
    invalid: <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-block"><IconBlock />Not valid · {info.number} checked at {t}</span>,
    unavailable: (
      <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-warn">
        <IconWarn />VIES didn't answer at {t}{info.code ? ` (${info.code})` : ""}. Try again in a few minutes.
      </span>
    ),
  }[info.state];
  return (
    <div className="grid gap-1">
      {head}
      {info.state === "valid" ? (
        info.name || info.address ? (
          <div className="mt-2 grid gap-0.5 rounded-card bg-sunken px-3 py-2.5 text-sm">
            <div className="eyebrow">Registered to (from VIES)</div>
            <div className="font-semibold">{info.name || "Name not shared"}</div>
            {info.address ? <div className="whitespace-pre-line text-muted">{info.address}</div> : null}
            <p className="mt-1 text-[12.5px] text-muted">Check this matches the customer on the order.</p>
          </div>
        ) : (
          <p className="text-[12.5px] text-muted">{placeLabel(info.country)} doesn't share the registered name and address through VIES, so check them against the customer's own documents.</p>
        )
      ) : null}
      {info.requestIdentifier ? (
        <p className="text-[12.5px] text-muted">VIES consultation number: <span className="font-mono">{info.requestIdentifier}</span></p>
      ) : null}
    </div>
  );
}

export interface FooterState {
  inp: CheckInput;
  vies: ViesInfo | null;
  result: Result;
  orderRef: string;
  /** Clears the form for the next sale */
  reset: () => void;
}

export interface CheckerProps {
  rules: Rule[];
  rates: Rates;
  initial: Draft;
  organizationId: string;
  /** Show review notes and rule links (PVM admins) */
  showInternals: boolean;
  /** Where "View rule" goes, for admins */
  ruleHref?: (ruleId: string) => string;
  /** The client's warehouses, offered as the ship-from choices */
  warehouses?: string[];
  /** The client's most common sales, offered as one-click starting points */
  shortcuts?: Shortcut[];
  /** Ask for an order reference at the top (the live checker, not the admin's try-out) */
  askOrderRef?: boolean;
  /** Rendered under the answer: save to log, or save as test */
  footer?: (state: FooterState) => ReactNode;
  versionLabel?: ReactNode;
}

export function Checker({ rules, rates, initial, organizationId, showInternals, ruleHref, warehouses = [], shortcuts = [], askOrderRef, footer, versionLabel }: CheckerProps) {
  const [d, setD] = useState<Draft>(initial);
  const [vat, setVat] = useState<VatUi>({ status: "idle" });
  const [destFromVat, setDestFromVat] = useState(false);
  const [orderRef, setOrderRef] = useState("");
  const checkingFor = useRef<string | null>(null);
  const resultRef = useRef<HTMLElement>(null);
  const [resultInView, setResultInView] = useState(true);

  const model = useMemo(() => ({ rules, rates }), [rules, rates]);
  const plan = useMemo(() => planCheck(d, model), [d, model]);
  const res = useMemo(() => (plan.input ? evaluate(plan.input, model) : null), [plan, model]);
  const notes = useMemo(() => (res && plan.input ? [...res.notes, ...inputNotes(plan.input)] : []), [res, plan]);
  const fix = useMemo(() => (res?.level === "block" && plan.input ? unblockingDispatch(plan.input, model, warehouses) : null), [res, plan, model, warehouses]);
  const update = (patch: Partial<Draft>) => setD((p) => ({ ...p, ...patch }));

  function reset() {
    checkingFor.current = null;
    setD({ type: "", vatNumber: "", vies: "unchecked", dest: "", cust: "", dispatch: "", value: "" });
    setVat({ status: "idle" });
    setDestFromVat(false);
    setOrderRef("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function checkVat() {
    const fmt = checkVatFormat(d.vatNumber);
    if (!fmt.ok) {
      update({ vies: "unchecked" });
      setVat({ status: "error", message: fmt.reason });
      return;
    }
    update({ vatNumber: fmt.clean });
    checkingFor.current = fmt.clean;
    setVat({ status: "checking" });
    let r: any;
    try {
      const resp = await fetch("/api/vies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vatNumber: fmt.clean, organizationId }),
      });
      r = await resp.json();
    } catch {
      r = { state: "unavailable", code: "NETWORK" };
    }
    if (checkingFor.current !== fmt.clean) return; // number edited while checking
    if (!r?.state || r.state === "error") {
      update({ vies: "unchecked" });
      setVat({ status: "error", message: r?.reason ?? `VIES couldn't check that number${r?.code ? ` (${r.code})` : ""}. Check it's typed correctly.` });
      return;
    }
    update({ vies: r.state });
    setVat({
      status: "done",
      info: { id: r.id ?? "", number: fmt.clean, country: fmt.country, state: r.state, code: r.code, name: r.name, address: r.address, requestIdentifier: r.requestIdentifier, at: new Date().toISOString() },
    });
  }

  // Check the VAT number with VIES once it's typed in full: no button to press
  useEffect(() => {
    if (d.type !== "B2B" || vat.status !== "idle" || !checkVatFormat(d.vatNumber).ok) return;
    const t = setTimeout(checkVat, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.type, d.vatNumber, vat.status]);

  // The VAT number says which country the customer is in: use it for the delivery until told otherwise
  useEffect(() => {
    if (plan.vatCountry && !d.dest) {
      update({ dest: plan.vatCountry });
      setDestFromVat(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan.vatCountry]);

  // On small screens the answer sits below the questions: show a bar that jumps to it
  useEffect(() => {
    const el = resultRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setResultInView(e.isIntersecting), { threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const viesInfo = vat.status === "done" ? vat.info : null;
  const showRetry = d.type === "B2B" && (vat.status === "error" || (vat.status === "done" && vat.info.state === "unavailable"));
  let n = 1;

  return (
    <>
      {shortcuts.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-muted">Start from a usual sale:</span>
          {shortcuts.map((s) => (
            <button
              key={routeLabel(s)}
              type="button"
              onClick={() => {
                update({ type: s.type, dest: s.dest, cust: s.cust !== s.dest ? s.cust : "", dispatch: s.dispatch });
                setDestFromVat(false);
              }}
              className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] font-medium text-ink hover:border-accent hover:text-accent"
            >
              {routeLabel(s)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-7">
        <form
          className="overflow-hidden rounded-card border border-line bg-surface [&>*:first-child]:border-t-0"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            if (d.type === "B2B" && d.vatNumber.trim()) checkVat();
          }}
        >
          {askOrderRef ? (
            <div className="grid gap-2 border-t border-line px-5 pt-4 pb-5">
              <label htmlFor="orderRef" className="text-[14px] font-medium text-head">
                Order reference <span className="font-normal text-muted">(optional)</span>
              </label>
              <input id="orderRef" value={orderRef} onChange={(e) => setOrderRef(e.target.value)} maxLength={120} placeholder="e.g. SO-10482" className="field-control" />
            </div>
          ) : null}

          <Question n={n++} label="Who's the customer?" labelId="lab-type">
            <Seg<SaleType>
              name="type"
              labelledBy="lab-type"
              value={d.type}
              onChange={(v) => update({ type: v })}
              options={[{ value: "B2B", label: "A business" }, { value: "B2C", label: "A consumer" }]}
            />
            {d.type === "B2B" ? (
              <div className="grid gap-2 pt-1">
                <label htmlFor="vat" className="text-[13.5px] font-medium text-head">Their EU VAT number</label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="vat"
                    type="text"
                    spellCheck={false}
                    placeholder="e.g. DE123456789"
                    value={d.vatNumber}
                    onChange={(e) => {
                      checkingFor.current = null;
                      update({ vatNumber: e.target.value, vies: "unchecked" });
                      setVat({ status: "idle" });
                    }}
                    className="field-control flex-[1_1_180px] font-mono tracking-[0.02em] uppercase placeholder:normal-case"
                  />
                  {showRetry ? <Button type="submit">Check again</Button> : null}
                </div>
                <div aria-live="polite">
                  <VatStatus vat={vat} number={d.vatNumber} />
                </div>
              </div>
            ) : null}
          </Question>

          <Question
            n={n++}
            label="Where are the goods going?"
            htmlFor="dest"
            hint={destFromVat && d.dest === plan.vatCountry ? "Filled in from the VAT number. Change it if the goods go somewhere else." : undefined}
          >
            <PlaceSelect
              id="dest"
              value={d.dest}
              onChange={(v) => {
                update({ dest: v });
                setDestFromVat(false);
              }}
            />
          </Question>

          {plan.askCust ? (
            <Question n={n++} label="Where is the customer based?" htmlFor="cust" hint="Asked because there's no EU VAT number: a customer outside the EU is treated as a consumer.">
              <PlaceSelect id="cust" value={d.cust} onChange={(v) => update({ cust: v })} emptyPickable emptyLabel={`Same country (${placeLabel(d.dest)})`} />
            </Question>
          ) : null}

          <Question n={n++} label="Where is it shipping from?" labelId="lab-dispatch">
            <ShipsFrom value={d.dispatch} warehouses={warehouses} onChange={(v) => update({ dispatch: v })} />
          </Question>

          {plan.askValue ? (
            <Question n={n++} label="Parcel value" labelId="lab-value" hint="Only asked for UK stock sold to an EU consumer. It decides between IOSS and import VAT at the border.">
              <Seg
                name="value"
                labelledBy="lab-value"
                value={d.value}
                onChange={(v) => update({ value: v })}
                options={[{ value: "low", label: "€150 or less" }, { value: "high", label: "Over €150" }]}
              />
            </Question>
          ) : null}
        </form>

        <section ref={resultRef} aria-live="polite" aria-label="Answer" className="overflow-hidden rounded-card border border-line bg-surface lg:sticky lg:top-[86px]">
          {res && plan.input ? (
            <Answer
              res={res}
              notes={notes}
              rules={rules}
              fix={fix}
              onFix={(dispatch) => update({ dispatch })}
              showInternals={showInternals}
              ruleHref={ruleHref}
              versionLabel={versionLabel}
              footer={footer ? footer({ inp: plan.input, vies: viesInfo, result: res, orderRef, reset }) : null}
            />
          ) : (
            <div className="grid gap-3 px-5 py-6">
              <p className="text-[15px] font-medium text-head">Answer the questions to see how to invoice this sale.</p>
              <ul className="grid gap-1.5 text-[13.5px] text-muted">
                {plan.missing.map((q) => (
                  <li key={q} className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-line" aria-hidden />{MISSING_LABEL[q]}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {res && !resultInView ? (
        <button
          type="button"
          onClick={() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="fixed inset-x-3 bottom-3 z-30 flex items-center gap-2.5 rounded-card border border-line bg-surface px-4 py-3 text-left shadow-lg lg:hidden"
        >
          <LevelIcon level={res.level} />
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-head">{headline(res)}</span>
          <span className="shrink-0 text-[13px] font-semibold text-accent">See answer</span>
        </button>
      ) : null}
    </>
  );
}

function Answer({ res, notes, rules, fix, onFix, showInternals, ruleHref, versionLabel, footer }: {
  res: Result;
  notes: { level: "ok" | "warn" | "block" | "info"; text: string }[];
  rules: Rule[];
  fix: { dispatch: string; result: Result } | null;
  onFix: (dispatch: string) => void;
  showInternals: boolean;
  ruleHref?: (ruleId: string) => string;
  versionLabel?: ReactNode;
  footer: ReactNode;
}) {
  const mustDo = notes.filter((x) => x.level === "warn" || x.level === "block");
  const alsoNote = notes.filter((x) => x.level === "info" || x.level === "ok");
  const ent = res.entity ? ENTITY[res.entity] : null;
  return (
    <>
      <StatusBar level={res.level}>{LEVEL_LABEL[res.level]}</StatusBar>
      <div className="grid gap-1.5 px-5 pt-5 pb-4">
        <h2 className="text-[21px] leading-snug font-semibold text-head">{headline(res)}</h2>
        {res.f.downgraded ? <p className="text-[13.5px] text-muted">Treated as a consumer sale, because VIES says the VAT number isn't valid.</p> : null}
      </div>

      {res.level === "block" ? (
        <Section title="Why">
          <Notes notes={mustDo} />
          {fix ? (
            <div className="mt-2 grid gap-3 rounded-card border border-line bg-sunken p-4">
              <p className="text-[14px]">
                <b>Ship it from {inPlace(fix.dispatch)} instead?</b> Then: {headline(fix.result).replace(/^Invoice/, "invoice")}.
              </p>
              <div>
                <Button type="button" variant="primary" onClick={() => onFix(fix.dispatch)}>Check again from {inPlace(fix.dispatch)}</Button>
              </div>
            </div>
          ) : (
            <p className="text-[13.5px] text-muted">None of the usual ship-from choices avoids this. Ask PVM Consultants how to handle the sale.</p>
          )}
        </Section>
      ) : (
        <>
          {mustDo.length ? (
            <Section title="Before you invoice">
              <Notes notes={mustDo} />
            </Section>
          ) : null}
          <Section title="For the invoice">
            {ent ? (
              <div className="flex items-start gap-3 text-[14px]">
                <span className={cx("shrink-0 rounded-field px-2 py-1 font-mono text-[13px] font-semibold", res.entity === "UK" ? "bg-btn text-head" : "bg-accent-soft text-accent")}>{res.entity}</span>
                <div>
                  <b>{ent.short}</b>
                  <div className="text-[13.5px] text-muted">{ent.text}</div>
                </div>
              </div>
            ) : null}
            {res.invoice ? <Wording text={res.invoice} /> : null}
            <div>
              <CopyButton text={invoiceText(res)} label="Copy all for the invoice" variant="primary" />
            </div>
          </Section>
          {alsoNote.length ? (
            <Section title="Also note">
              <Notes notes={alsoNote} />
            </Section>
          ) : null}
        </>
      )}

      <details className="group border-t border-line" open={showInternals || undefined}>
        <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3.5 text-[13.5px] font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
          <IconChevronRight className="transition-transform group-open:rotate-90" />
          Details
        </summary>
        <dl className="grid gap-2.5 px-5 pb-5 text-[13.5px]">
          <DetailRow term="Tax code"><span className="font-mono">{res.code}</span></DetailRow>
          <DetailRow term="Decided by">
            {res.rule ? (
              <span className="flex flex-wrap items-center gap-2">
                <span>{showInternals ? `Rule ${res.idx + 1} of ${rules.length}: ` : ""}{res.rule.name}</span>
                {showInternals && res.rule.signoff ? <Chip tone="outline-warn">Needs sign-off</Chip> : null}
                {showInternals && ruleHref ? <Link to={ruleHref(res.rule.id)} className="font-semibold text-accent underline underline-offset-3">View rule</Link> : null}
              </span>
            ) : (
              "No rule matched this sale"
            )}
          </DetailRow>
          {res.rule?.source ? (
            <DetailRow term="Legal reference">
              {/^https?:\/\//.test(res.rule.source) ? <a href={res.rule.source} target="_blank" rel="noreferrer" className="text-accent underline underline-offset-3 [overflow-wrap:anywhere]">{res.rule.source}</a> : res.rule.source}
            </DetailRow>
          ) : null}
          {showInternals && res.rule?.note ? <DetailRow term="Review note"><span className="text-muted">{res.rule.note}</span></DetailRow> : null}
          {versionLabel ? <DetailRow term="Rules">{versionLabel}</DetailRow> : null}
        </dl>
      </details>

      {footer ? <div className="border-t border-line px-5 pt-4 pb-5">{footer}</div> : null}
    </>
  );
}

function DetailRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[130px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-muted">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-2.5 border-t border-line px-5 py-4">
      <div className="eyebrow">{title}</div>
      {children}
    </div>
  );
}

function CopyButton({ text, label, variant }: { text: string; label: string; variant?: "primary" }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [text]);
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}

function Wording({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-card border border-line bg-sunken py-3 pr-3 pl-3.5">
      <p className="min-w-0 flex-1 text-[14.5px]">{text}</p>
      <CopyButton text={text} label="Copy" />
    </div>
  );
}

/** Save-to-log form shown under the answer on the live checker */
export function SaveToLog({ ruleSetId, inp, vies, orderRef, reset }: { ruleSetId: string; inp: CheckInput; vies: ViesInfo | null; orderRef: string; reset: () => void }) {
  const fetcher = useFetcher<{ ok: boolean; id?: string; error?: string }>();
  const saving = fetcher.state !== "idle";
  const saved = fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.id ? fetcher.data.id : null;
  const sale: CheckInput = { ...inp, vatNumber: inp.type === "B2B" ? inp.vatNumber ?? "" : "" };
  // A new answer after saving: the old "Saved" message no longer applies
  const key = JSON.stringify([sale, orderRef]);
  const [savedFor, setSavedFor] = useState<string | null>(null);
  useEffect(() => {
    if (saved) setSavedFor(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);
  const showSaved = saved && savedFor === key;
  return (
    <fetcher.Form method="post" className="grid gap-2">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="ruleSetId" value={ruleSetId} />
      <input type="hidden" name="sale" value={JSON.stringify(sale)} />
      <input type="hidden" name="orderRef" value={orderRef} />
      <input type="hidden" name="viesLookupId" value={vies && vies.number === (inp.vatNumber ?? "").toUpperCase() ? vies.id : ""} />
      {showSaved ? (
        <div className="flex flex-wrap items-center gap-3" aria-live="polite">
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-ok"><IconOk />Saved{orderRef ? ` as ${orderRef}` : ""}</span>
          <Link to={`/history/${saved}`} className="text-[13.5px] font-semibold text-accent underline underline-offset-3">View the record</Link>
          <Button type="button" size="sm" onClick={reset}>Check another sale</Button>
        </div>
      ) : (
        <>
          <div>
            <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save to log"}</Button>
          </div>
          <p className="text-[13px] text-muted" aria-live="polite">
            {fetcher.data?.error ? (
              <span className="font-semibold text-block">{fetcher.data.error}</span>
            ) : orderRef ? (
              `Keeps this answer, the rules version and any VIES check as the record for ${orderRef}.`
            ) : (
              "Keeps this answer as a record. Add the order reference at the top so you can find it later."
            )}
          </p>
        </>
      )}
    </fetcher.Form>
  );
}
