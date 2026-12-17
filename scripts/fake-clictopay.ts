import crypto from "node:crypto";
import http from "node:http";

type FakeOrder = {
  orderId: string;
  orderNumber: string;
  amount: number;
  currency: string;
  returnUrl: string;
  failUrl: string;
  language: string;
  description: string;
  sessionTimeoutSecs?: number;
  orderStatus: number;
  actionCode: number;
  refundedAmount: number;
};

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 64 * 1024) {
        req.destroy();
        reject(new Error("Payload too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function json(res: http.ServerResponse, statusCode: number, body: Record<string, unknown>) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function appendOrderId(targetUrl: string, orderId: string) {
  const url = new URL(targetUrl);
  url.searchParams.set("orderId", orderId);
  return url.toString();
}

export function createFakeClicToPayHandler(publicOriginResolver: () => string) {
  const ordersById = new Map<string, FakeOrder>();
  const orderIdByNumber = new Map<string, string>();

  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const reqUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = reqUrl.pathname;

    if (req.method === "GET" && pathname === "/health") {
      json(res, 200, { ok: true, orders: ordersById.size });
      return;
    }

    if (req.method === "POST" && pathname.endsWith("/register.do")) {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const userName = params.get("userName")?.trim();
      const password = params.get("password")?.trim();
      const orderNumber = params.get("orderNumber")?.trim();
      const amount = Number(params.get("amount"));
      const currency = params.get("currency")?.trim() || "788";
      const returnUrl = params.get("returnUrl")?.trim();
      const failUrl = params.get("failUrl")?.trim() || returnUrl;
      const language = params.get("language")?.trim() || "fr";
      const description = params.get("description")?.trim() || "ANEI Order";
      const timeoutRaw = params.get("sessionTimeoutSecs")?.trim();
      const sessionTimeoutSecs = timeoutRaw ? Number(timeoutRaw) : undefined;

      if (!userName || !password) {
        json(res, 200, { errorCode: "5", errorMessage: "Access denied" });
        return;
      }
      if (
        !orderNumber ||
        !returnUrl ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        (sessionTimeoutSecs !== undefined && (!Number.isSafeInteger(sessionTimeoutSecs) || sessionTimeoutSecs <= 0))
      ) {
        json(res, 200, { errorCode: "4", errorMessage: "Invalid parameters" });
        return;
      }

      const existingId = orderIdByNumber.get(orderNumber);
      if (existingId) {
        const existing = ordersById.get(existingId);
        if (existing && existing.orderStatus === 0) {
          json(res, 200, {
            orderId: existing.orderId,
            formUrl: `${publicOriginResolver()}/payment/merchants/clictopay/pay?orderId=${encodeURIComponent(existing.orderId)}`,
          });
          return;
        }
        json(res, 200, { errorCode: "1", errorMessage: "Order number already processed" });
        return;
      }

      const orderId = crypto.randomUUID();
      ordersById.set(orderId, {
        orderId,
        orderNumber,
        amount,
        currency,
        returnUrl,
        failUrl: failUrl ?? returnUrl,
        language,
        description,
        sessionTimeoutSecs,
        orderStatus: 0,
        actionCode: 0,
        refundedAmount: 0,
      });
      orderIdByNumber.set(orderNumber, orderId);

      json(res, 200, {
        orderId,
        formUrl: `${publicOriginResolver()}/payment/merchants/clictopay/pay?orderId=${encodeURIComponent(orderId)}`,
      });
      return;
    }

    if (req.method === "POST" && pathname.endsWith("/getOrderStatusExtended.do")) {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const userName = params.get("userName")?.trim();
      const password = params.get("password")?.trim();
      const orderId = params.get("orderId")?.trim();

      if (!userName || !password) {
        json(res, 200, { errorCode: "5", errorMessage: "Access denied" });
        return;
      }
      const order = orderId ? ordersById.get(orderId) : undefined;
      if (!order) {
        json(res, 200, { errorCode: "6", errorMessage: "Order not found" });
        return;
      }

      json(res, 200, {
        errorCode: "0",
        errorMessage: "",
        orderNumber: order.orderNumber,
        orderStatus: order.orderStatus,
        actionCode: order.actionCode,
        amount: order.amount,
        currency: order.currency,
        cardAuthInfo: {
          pan: "411111******1111",
          expiration: "1229",
          cardholderName: "TEST HOLDER",
        },
      });
      return;
    }

    if (req.method === "POST" && pathname.endsWith("/refund.do")) {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const userName = params.get("userName")?.trim();
      const password = params.get("password")?.trim();
      const orderId = params.get("orderId")?.trim();
      const amount = Number(params.get("amount"));

      if (!userName || !password) {
        json(res, 200, { errorCode: "5", errorMessage: "Access denied" });
        return;
      }
      const order = orderId ? ordersById.get(orderId) : undefined;
      if (!order) {
        json(res, 200, { errorCode: "6", errorMessage: "Order not found" });
        return;
      }
      if (![2, 4].includes(order.orderStatus)) {
        json(res, 200, { errorCode: "7", errorMessage: "Order is not paid" });
        return;
      }
      if (!Number.isSafeInteger(amount) || amount <= 0 || order.refundedAmount + amount > order.amount) {
        json(res, 200, { errorCode: "7", errorMessage: "Invalid refund amount" });
        return;
      }

      order.refundedAmount += amount;
      if (order.refundedAmount === order.amount) {
        order.orderStatus = 4;
      }
      json(res, 200, { errorCode: "0", errorMessage: "" });
      return;
    }

    if (req.method === "POST" && pathname.endsWith("/reverse.do")) {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const userName = params.get("userName")?.trim();
      const password = params.get("password")?.trim();
      const orderId = params.get("orderId")?.trim();

      if (!userName || !password) {
        json(res, 200, { errorCode: "5", errorMessage: "Access denied" });
        return;
      }
      const order = orderId ? ordersById.get(orderId) : undefined;
      if (!order) {
        json(res, 200, { errorCode: "6", errorMessage: "Order not found" });
        return;
      }
      order.orderStatus = 3;
      json(res, 200, { errorCode: "0", errorMessage: "" });
      return;
    }

    if (req.method === "GET" && pathname === "/payment/merchants/clictopay/pay") {
      const orderId = reqUrl.searchParams.get("orderId")?.trim() ?? "";
      const order = ordersById.get(orderId);
      if (!order) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Order not found");
        return;
      }

      const ar = order.language === "ar";
      const amountTnd = (order.amount / 1000).toFixed(3);
      const dir = ar ? "rtl" : "ltr";
      const html = `<!doctype html>
<html lang="${escapeHtml(order.language)}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>ClicToPay Local Simulator</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f3f6fb; color: #0f172a; margin: 0; padding: 24px; display: grid; place-items: center; min-height: 100vh; }
    .card { width: 100%; max-width: 440px; background: #fff; border: 1px solid #dbe3ef; border-radius: 16px; padding: 24px; box-shadow: 0 12px 30px rgba(15,23,42,0.08); }
    .badge { display: inline-block; font-size: 12px; font-weight: 700; color: #0b4a9f; background: #eaf2ff; padding: 4px 10px; border-radius: 999px; }
    h1 { font-size: 20px; margin: 12px 0 6px; }
    .meta { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; margin: 16px 0; font-size: 14px; display: grid; gap: 6px; }
    .row { display: flex; justify-content: space-between; gap: 12px; }
    .actions { display: grid; gap: 10px; margin-top: 18px; }
    button { width: 100%; min-height: 44px; border-radius: 10px; border: 0; font-size: 15px; font-weight: 700; cursor: pointer; }
    .pay { background: #0056d2; color: #fff; }
    .decline { background: #fee2e2; color: #991b1b; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">ClicToPay · Test local</span>
    <h1>${ar ? "بوابة الدفع المحلية ClicToPay" : "Passerelle de test ClicToPay"}</h1>
    <p>${ar ? "بيئة محاكاة محلية للاختبارات فقط." : "Simulateur local pour le développement et les tests uniquement."}</p>
    <div class="meta">
      <div class="row"><span>${ar ? "الطلب" : "Commande"}</span><strong>${escapeHtml(order.orderNumber)}</strong></div>
      <div class="row"><span>${ar ? "الوصف" : "Objet"}</span><strong>${escapeHtml(order.description)}</strong></div>
      <div class="row"><span>${ar ? "المبلغ" : "Montant"}</span><strong>${escapeHtml(amountTnd)} TND</strong></div>
    </div>
    <form method="post" action="/payment/merchants/clictopay/pay" class="actions">
      <input type="hidden" name="orderId" value="${escapeHtml(order.orderId)}" />
      <button type="submit" name="action" value="pay" class="pay" data-testid="fake-clictopay-pay">
        ${ar ? "دفع (محاكاة القبول)" : "Pay / Payer"}
      </button>
      <button type="submit" name="action" value="decline" class="decline" data-testid="fake-clictopay-decline">
        ${ar ? "رفض البطاقة (محاكاة الرفض)" : "Decline / Refuser"}
      </button>
    </form>
  </main>
</body>
</html>`;

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }

    if (req.method === "POST" && pathname === "/payment/merchants/clictopay/pay") {
      const raw = await readBody(req);
      const params = new URLSearchParams(raw);
      const orderId = params.get("orderId")?.trim() ?? "";
      const action = params.get("action")?.trim() ?? "";
      const order = ordersById.get(orderId);
      if (!order) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Order not found");
        return;
      }

      if (action === "pay") {
        order.orderStatus = 2;
        order.actionCode = 0;
        res.writeHead(303, { Location: appendOrderId(order.returnUrl, order.orderId) });
        res.end();
        return;
      }

      order.orderStatus = 6;
      order.actionCode = 5;
      res.writeHead(303, { Location: appendOrderId(order.failUrl, order.orderId) });
      res.end();
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  };
}

export async function startFakeClicToPayServer(port = Number(process.env.FAKE_CLICTOPAY_PORT ?? 4010)) {
  let boundPort = port;
  const server = http.createServer((req, res) => {
    void handler(req, res).catch(() => {
      if (!res.headersSent) json(res, 500, { errorCode: "99", errorMessage: "Internal error" });
    });
  });
  const handler = createFakeClicToPayHandler(() => `http://localhost:${boundPort}`);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr !== "string") {
        boundPort = addr.port;
      }
      resolve();
    });
  });

  return {
    port: boundPort,
    baseUrl: `http://localhost:${boundPort}/payment/rest`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

if (process.argv[1]?.endsWith("fake-clictopay.ts")) {
  const port = Number(process.env.FAKE_CLICTOPAY_PORT ?? 4010);
  startFakeClicToPayServer(port)
    .then((srv) => {
      console.log(`Fake ClicToPay server listening on ${srv.baseUrl}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
