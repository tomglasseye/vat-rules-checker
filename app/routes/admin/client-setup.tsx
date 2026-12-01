import { data, Form, useNavigation } from "react-router";
import { Button, Card, CardHeader, PageHeader } from "~/components/ui";
import { EU_NAMES, placeLabel } from "~/engine";
import { authContext, clientFromSlug } from "~/lib/auth.server";
import { getClientSetup, saveClientSetup } from "~/models/clients.server";
import type { Route } from "./+types/client-setup";

export const meta: Route.MetaFunction = () => [{ title: "Set-up · Admin · VAT Rules Checker" }];

export async function loader({ params, context }: Route.LoaderArgs) {
  const org = clientFromSlug(context.get(authContext), params.slug);
  return { client: { name: org.name }, setup: await getClientSetup(org.id) };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const org = clientFromSlug(context.get(authContext), params.slug);
  const form = await request.formData();
  const warehouses = form.getAll("warehouse").map(String);
  await saveClientSetup(org.id, { warehouses });
  if (!warehouses.length) return data({ ok: true, message: "Saved. With no warehouses ticked, the checker offers every country." });
  return { ok: true, message: `Saved. The checker now offers ${warehouses.map(placeLabel).join(", ")} first.` };
}

export default function ClientSetup({ loaderData, actionData }: Route.ComponentProps) {
  const { client, setup } = loaderData;
  const busy = useNavigation().state === "submitting";
  const box = (value: string) => (
    <label key={value} className="flex items-center gap-2.5 text-[14px]">
      <input type="checkbox" name="warehouse" value={value} defaultChecked={setup.warehouses.includes(value)} className="size-4 accent-primary" />
      {placeLabel(value)}
    </label>
  );
  return (
    <>
      <PageHeader title="Set-up" intro={`Facts about ${client.name} that shape what its staff are asked.`} />
      <Card className="max-w-[760px]">
        <CardHeader title="Ships from" sub="Where this client holds stock. The checker offers these as the ship-from choices, and suggests one of them when a sale is blocked. Staff can still pick another country if they need to." />
        <Form method="post" className="grid gap-5 p-5">
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-[13px] font-medium text-muted">Outside the EU</legend>
            {box("UK")}
          </fieldset>
          <fieldset className="grid gap-x-6 gap-y-2 sm:grid-cols-3">
            <legend className="mb-1 text-[13px] font-medium text-muted">EU</legend>
            {EU_NAMES.map(box)}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
            {actionData ? <p className="text-[13px] font-semibold text-ok" role="status">{actionData.message}</p> : null}
          </div>
        </Form>
      </Card>
    </>
  );
}
