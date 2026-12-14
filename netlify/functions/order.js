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

  return {
    subject: "Order Confirmation — 3D Hub",
    text:
      `${hello}\n\nThank you for your purchase at 3D Hub. We will ship your order as soon as possible.\n\n` +
      `Receipt\nOrder number: #${orderNo}\nDate: ${date}\n` +
      lines.join("\n") +
      `\nTotal: ${total}\n` +
      (addr ? `\nDelivery: ${addr}` : "") +
      (phone ? `\nPhone: ${phone}` : "") +
      `\n\nKind regards,\n3D Hub`,
    html:
      `<p>${esc(hello)}</p>` +
      `<p>Thank you for your purchase at 3D Hub. We will ship your order as soon as possible.</p>` +
      `<p><b>Receipt</b><br>Order number: #${esc(String(orderNo))}<br>Date: ${esc(date)}</p>` +
      `<table cellpadding="6" style="border-collapse:collapse;border:1px solid #000">` +
      `<tr><th align="left">Item</th><th align="left">Qty</th><th align="left">Price</th></tr>` +
      tableRows.join("") +
      `<tr><td colspan="2"><b>Total</b></td><td><b>${esc(total)}</b></td></tr></table>` +
      (addr ? `<p><b>Delivery:</b> ${esc(addr)}</p>` : "") +
      (phone ? `<p><b>Phone:</b> ${esc(phone)}</p>` : "") +
      `<p>Kind regards,<br>3D Hub</p>`,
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
