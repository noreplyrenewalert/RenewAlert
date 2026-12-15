const crypto = require("crypto");
const attempts = new Map(); // best-effort limiter (resets when the function restarts)
const nodemailer = require("nodemailer");

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clean = (v) => String(v || "").trim();
const today = () =>
  new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Dubai",
  });

function money(v) {
  const s = clean(v);
  const n = s.replace(/^AED\s*/i, "").replace(/,/g, "");
  if (/^\d+(\.\d{1,2})?$/.test(n)) return { label: "AED " + Number(n).toFixed(2), value: Number(n) };
  return { label: s, value: 0 };
}

function res(statusCode, message, extra) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "https://the3dhub.netlify.app",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
    body: JSON.stringify({ message, ...(extra || {}) }),
  };
}

function signReject(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(body).digest("base64url");
  return body + "." + sig;
}

function transport() {
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
}

function buildCustomerConfirm(b, orderNo, date) {
  const name = clean(b.name);
  const hello = name ? `Hi ${name},` : "Hello,";
  const items = Array.isArray(b.items) ? b.items : [];
  const lines = [];
  const tableRows = [];
  let itemsTotal = 0;

  items.forEach((it) => {
    const title = clean(it.name || it.item);
    const qty = clean(it.qty || it.quantity || "1");
    const p = money(it.price);
    lines.push(`${title} × ${qty} — ${p.label}`);
    tableRows.push(`<tr><td>${esc(title)}</td><td>${esc(qty)}</td><td>${esc(p.label)}</td></tr>`);
    itemsTotal += p.value * (parseInt(qty, 10) || 1);
  });

  const prio = money(b.priority);
  const prep = money(b.prep);
  if (prio.label) {
    lines.push(`Priority delivery: ${prio.label}`);
    tableRows.push(`<tr><td colspan="2">Priority delivery</td><td>${esc(prio.label)}</td></tr>`);
  }
  if (prep.label) {
    lines.push(`Preparation: ${prep.label}`);
    tableRows.push(`<tr><td colspan="2">Preparation</td><td>${esc(prep.label)}</td></tr>`);
  }

  const totalNum = itemsTotal + prio.value + prep.value;
  const total = money(b.total).label || "AED " + totalNum.toFixed(2);
  const addr = [clean(b.address), clean(b.apartment)].filter(Boolean).join(", ");
  const phone = clean(b.phone);

  const SHOP = "https://the3dhub.netlify.app";
  const cell = "padding:12px 0;border-bottom:1px solid #ececec;font-size:15px;color:#111111;";
  const row = (label, right, sub) =>
    `<tr><td style="${cell}">${esc(label)}${sub ? `<div style="font-size:13px;color:#777777;margin-top:2px">${esc(sub)}</div>` : ""}</td>` +
    `<td align="right" style="${cell}white-space:nowrap">${esc(right)}</td></tr>`;
  const rowsHtml =
    items.map((it) => {
      const q = parseInt(it.qty || it.quantity || "1", 10) || 1;
      const unit = money(it.price).value;
      return row(clean(it.name || it.item), "AED " + (unit * q).toFixed(2), "Qty " + q);
    }).join("") +
    (prio.label ? row("Priority delivery", prio.label) : "") +
    (prep.label ? row("Preparation", prep.label) : "");
  const step = (n, t, d) =>
    `<tr><td width="36" valign="top" style="padding:6px 0"><div style="width:26px;height:26px;border-radius:13px;background:#111111;color:#C6EE34;font:700 13px/26px Arial,sans-serif;text-align:center">${n}</div></td>` +
    `<td style="padding:6px 0;font-size:14px;line-height:20px;color:#333333"><b style="color:#111111">${t}</b><br>${d}</td></tr>`;
  const shell =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>` +
    `<body style="margin:0;padding:0;background:#f2f2ee">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">Order #${esc(String(orderNo))} is confirmed. Here is your receipt.</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2ee"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:Arial,Helvetica,sans-serif">` +
    `<tr><td style="background:#111111;border-radius:16px 16px 0 0;padding:22px 28px;font-size:20px;font-weight:800;letter-spacing:2px;color:#C6EE34">3D HUB</td></tr>` +
    `<tr><td style="background:#ffffff;padding:32px 28px 8px">` +
    `<div style="font-size:13px;font-weight:700;letter-spacing:1px;color:#FE2091;text-transform:uppercase">Order confirmed</div>` +
    `<div style="font-size:26px;line-height:32px;font-weight:800;color:#111111;margin-top:8px">${esc(name ? "Thank you, " + name + "!" : "Thank you!")}</div>` +
    `<div style="font-size:15px;line-height:22px;color:#444444;margin-top:10px">We have your order and will ship it as soon as possible.</div>` +
    `<div style="margin-top:18px;padding:12px 16px;background:#f6f6f2;border-radius:10px;font-size:14px;color:#111111"><b>Order #${esc(String(orderNo))}</b> &nbsp;·&nbsp; ${esc(date)}</div>` +
    `</td></tr>` +
    `<tr><td style="background:#ffffff;padding:8px 28px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}` +
    `<tr><td style="padding:16px 0 4px;font-size:17px;font-weight:800;color:#111111">Total</td><td align="right" style="padding:16px 0 4px;font-size:17px;font-weight:800;color:#111111;white-space:nowrap">${esc(total)}</td></tr></table></td></tr>` +
    (addr || phone
      ? `<tr><td style="background:#ffffff;padding:16px 28px 8px"><div style="padding:14px 16px;border:1px solid #ececec;border-radius:10px;font-size:14px;line-height:21px;color:#333333"><b style="color:#111111">Delivery</b><br>${addr ? esc(addr) : ""}${addr && phone ? "<br>" : ""}${phone ? esc(phone) : ""}</div></td></tr>`
      : "") +
    `<tr><td style="background:#ffffff;padding:20px 28px 8px"><div style="font-size:15px;font-weight:800;color:#111111;margin-bottom:6px">What happens next</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
    step(1, "We print your order", "Made fresh, with care, in our studio.") +
    step(2, "We pack and ship it", "You will get a message when it is on its way.") +
    step(3, "Enjoy it", "Loved it? A quick review helps others a lot.") +
    `</table></td></tr>` +
    `<tr><td align="center" style="background:#ffffff;padding:20px 28px 32px;border-radius:0 0 16px 16px"><a href="${SHOP}" style="display:inline-block;background:#111111;color:#C6EE34;text-decoration:none;font-weight:700;font-size:15px;padding:14px 28px;border-radius:999px">Visit 3D Hub</a></td></tr>` +
    `<tr><td align="center" style="padding:18px 12px;font-size:12px;line-height:18px;color:#888888">Questions? Just reply to this email.<br>3D Hub</td></tr>` +
    `</table></td></tr></table></body></html>`;

  return {
    subject: `Order #${orderNo} confirmed — 3D Hub`,
    text:
      `${hello}\n\nThank you for your purchase at 3D Hub. We will ship your order as soon as possible.\n\n` +
      `Receipt\nOrder number: #${orderNo}\nDate: ${date}\n` +
      lines.join("\n") +
      `\nTotal: ${total}\n` +
      (addr ? `\nDelivery: ${addr}` : "") +
      (phone ? `\nPhone: ${phone}` : "") +
      `\n\nKind regards,\n3D Hub`,
    html: shell,
  };
}

function buildOwnerNotify(b, orderNo, date, rejectUrl) {
  const name = clean(b.name) || "—";
  const email = clean(b.to || b.email);
  const phone = clean(b.phone) || "—";
  const addr = [clean(b.address), clean(b.apartment)].filter(Boolean).join(", ") || "—";
  const items = Array.isArray(b.items) ? b.items : [];
  const itemLines = items
    .map((it) => `• ${clean(it.name || it.item)} × ${clean(it.qty || it.quantity || "1")} — ${money(it.price).label}`)
    .join("\n");
  const total = money(b.total).label || "—";

  return {
    subject: `New order #${orderNo} — 3D Hub`,
    text:
      `New order from the shop.\n\n` +
      `Order #${orderNo}\nDate: ${date}\nCustomer: ${name}\nEmail: ${email}\nPhone: ${phone}\nAddress: ${addr}\n\n` +
      `Items:\n${itemLines || "—"}\n` +
      (money(b.priority).label ? `Priority: ${money(b.priority).label}\n` : "") +
      (money(b.prep).label ? `Prep: ${money(b.prep).label}\n` : "") +
      `Total: ${total}\n\n` +
      `To reject this order and email the customer:\n${rejectUrl}\n`,
    html:
      `<p><b>New order from the shop</b></p>` +
      `<p>Order <b>#${esc(String(orderNo))}</b><br>Date: ${esc(date)}<br>` +
      `Customer: ${esc(name)}<br>Email: ${esc(email)}<br>Phone: ${esc(phone)}<br>Address: ${esc(addr)}</p>` +
      `<pre style="font:14px/1.4 monospace;white-space:pre-wrap">${esc(itemLines || "—")}</pre>` +
      `<p><b>Total: ${esc(total)}</b></p>` +
      `<p><a href="${esc(rejectUrl)}" style="display:inline-block;padding:12px 18px;background:#000;color:#fff;text-decoration:none;font-weight:700">Reject order</a></p>` +
      `<p style="color:#666;font-size:13px">Reject sends a rejection email to the customer. Only use if you cannot fulfil the order.</p>`,
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return res(204, "ok");
  if (event.httpMethod !== "POST") return res(405, "Method not allowed");

  if ((event.body || "").length > 20000) return res(413, "Request too large.");
  const ip = event.headers["x-nf-client-connection-ip"] || "unknown";
  const nowMs = Date.now();
  const recent = (attempts.get(ip) || []).filter((t) => nowMs - t < 10 * 60 * 1000);
  if (recent.length >= 6) return res(429, "Too many orders. Try again later.");
  recent.push(nowMs);
  attempts.set(ip, recent);

  let b;
  try {
    b = JSON.parse(event.body || "{}");
  } catch {
    return res(400, "Invalid request.");
  }

  // No secret in the shop page: only accept requests coming from the shop's own website.
  const origin = (event.headers.origin || event.headers.Origin || "").replace(/\/$/, "");
  if (origin !== "https://the3dhub.netlify.app") return res(401, "Unauthorized.");

  const to = clean(b.to || b.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return res(400, "Valid customer email required.");

  const items = Array.isArray(b.items) ? b.items.filter((it) => clean(it.name || it.item)) : [];
  if (!items.length || items.length > 20) return res(400, "Order needs between 1 and 20 items.");

  const orderNo = clean(b.orderNo) || String(Math.floor(1000 + Math.random() * 5000));
  const date = today();
  const site = (process.env.URL || "https://3dhubmail.netlify.app").replace(/\/$/, "");

  const rejectToken = signReject({
    to,
    name: clean(b.name),
    orderNo,
    exp: Date.now() + 14 * 24 * 60 * 60 * 1000,
  });
  const rejectUrl = `${site}/.netlify/functions/reject?t=${encodeURIComponent(rejectToken)}`;

  const customer = buildCustomerConfirm({ ...b, to }, orderNo, date);
  const owner = buildOwnerNotify({ ...b, to }, orderNo, date, rejectUrl);

  try {
    const t = transport();
    await t.sendMail({
      from: `"3D Hub" <${process.env.GMAIL_USER}>`,
      to,
      subject: customer.subject,
      text: customer.text,
      html: customer.html,
    });
    await t.sendMail({
      from: `"3D Hub Orders" <${process.env.GMAIL_USER}>`,
      to: process.env.GMAIL_USER,
      subject: owner.subject,
      text: owner.text,
      html: owner.html,
    });
    return res(200, "Order confirmed.", { orderNo });
  } catch (e) {
    console.error(e);
    return res(500, "Could not send the email. Check the Gmail settings.");
  }
};
