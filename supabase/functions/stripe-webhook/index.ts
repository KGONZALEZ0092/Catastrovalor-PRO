// =====================================================================
// Viviendia · Webhook de Stripe → tabla subscriptions
// Despliegue y configuración: ver PAGOS.md
//
// Variables (Supabase → Edge Functions → Secrets):
//   STRIPE_SECRET_KEY       sk_live_... (o sk_test_...)
//   STRIPE_WEBHOOK_SECRET   whsec_...
//   PRICE_PRO               price_... del plan Pro
//   PRICE_AGENCIA           price_... del plan Agencia
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY las pone Supabase automáticamente.
// =====================================================================
import Stripe from "npm:stripe@17";
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { httpClient: Stripe.createFetchHttpClient() });
const cryptoProvider = Stripe.createSubtleCryptoProvider();
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false }
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function planOf(sub: Stripe.Subscription): "pro" | "agencia" | "free" {
  const prices = sub.items.data.map((i) => i.price.id);
  if (prices.includes(Deno.env.get("PRICE_AGENCIA") ?? "")) return "agencia";
  if (prices.includes(Deno.env.get("PRICE_PRO") ?? "")) return "pro";
  return "free";
}

async function saveSubscription(userId: string, sub: Stripe.Subscription) {
  const end = (sub as any).current_period_end ?? sub.items.data[0]?.current_period_end;
  const { error } = await admin.from("subscriptions").upsert({
    user_id: userId,
    plan: planOf(sub),
    status: sub.status,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    stripe_subscription_id: sub.id,
    updated_at: new Date().toISOString()
  });
  if (error) throw error;
}

Deno.serve(async (req) => {
  const signature = req.headers.get("Stripe-Signature");
  if (req.method !== "POST" || !signature) return new Response("Bad request", { status: 400 });
  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, Deno.env.get("STRIPE_WEBHOOK_SECRET")!, undefined, cryptoProvider);
  } catch (_) {
    return new Response("Firma no válida", { status: 400 });
  }

  try {
    if (event.type === "checkout.session.completed") {
      const s = event.data.object as Stripe.Checkout.Session;
      const userId = s.client_reference_id ?? "";
      if (UUID.test(userId) && s.subscription) {
        const sub = await stripe.subscriptions.retrieve(String(s.subscription));
        // Guardamos el usuario en la suscripción para los eventos siguientes
        await stripe.subscriptions.update(sub.id, { metadata: { ...sub.metadata, user_id: userId } });
        await saveSubscription(userId, sub);
      }
    } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted" || event.type === "customer.subscription.created") {
      const sub = event.data.object as Stripe.Subscription;
      let userId = sub.metadata?.user_id ?? "";
      if (!UUID.test(userId)) {
        const { data } = await admin.from("subscriptions").select("user_id").eq("stripe_subscription_id", sub.id).maybeSingle();
        userId = data?.user_id ?? "";
      }
      if (UUID.test(userId)) await saveSubscription(userId, sub);
    }
  } catch (err) {
    console.error(err);
    return new Response("Error guardando la suscripción", { status: 500 });
  }
  return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json" } });
});
