const crypto = require("crypto");
const nodemailer = require("nodemailer");

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const clean = (v) => String(v || "").trim();

function page(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;font:17px/1.5 Helvetica,Arial,sans-serif;background:#fff;color:#000}main{max-width:480px;margin:0 auto;padding:56px 24px}h1{font-size:28px;margin:0 0 16px}a{color:#000}</style></head>
<body><main><h1>${esc(title)}</h1>${body}</main></body></html>`;
}

function verify(token) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig) return null;
  const good = crypto.createHmac("sha256", process.env.SESSION_SECRET).update(body).digest("base64url");
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!data || !data.to || !data.orderNo) return null;
    if (data.exp && Number(data.exp) < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

exports.handler = async (event) => {
  if (event.httpMethod !== "GET" && event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method not allowed" };
  }

  let token = (event.queryStringParameters && event.queryStringParameters.t) || "";
  if (event.httpMethod === "POST") {
    const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString() : event.body || "";
    token = new URLSearchParams(raw).get("t") || token;
  }
  const data = verify(token);
  if (!data) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      body: page("Link expired", "<p>This reject link is invalid or has expired.</p>"),
    };
  }

  const name = clean(data.name);
  const hello = name ? `Hi ${name},` : "Hello,";
  const orderNo = clean(data.orderNo);
  const to = clean(data.to);

  if (event.httpMethod === "GET") {
    return {
      statusCode: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      body: page(
        "Reject this order?",
        `<p>This will email <b>${esc(to)}</b> to say order <b>#${esc(orderNo)}</b> cannot be fulfilled.</p>` +
          `<form method="POST" action=""><input type="hidden" name="t" value="${esc(token)}">` +
          `<button type="submit" style="padding:14px 20px;background:#000;color:#fff;border:2px solid #000;font:inherit;font-weight:700;cursor:pointer">Yes, reject and email the customer</button></form>`
      ),
    };
  }

  const text =
    `${hello}\n\nWe're sorry — we are unable to fulfil your order #${orderNo} from 3D Hub.\n\n` +
    `If you already paid or have questions, reply to this email and we will help.\n\nKind regards,\n3D Hub`;
  const html =
    `<p>${esc(hello)}</p>` +
    `<p>We're sorry — we are unable to fulfil your order <b>#${esc(orderNo)}</b> from 3D Hub.</p>` +
    `<p>If you already paid or have questions, reply to this email and we will help.</p>` +
    `<p>Kind regards,<br>3D Hub</p>`;

  try {
    const t = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    });
    await t.sendMail({
      from: `"3D Hub" <${process.env.GMAIL_USER}>`,
      to,
      subject: `Order #${orderNo} — unable to fulfil`,
      text,
      html,
    });
    return {
      statusCode: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      body: page(
        "Order rejected",
        `<p>Rejection email sent to <b>${esc(to)}</b> for order <b>#${esc(orderNo)}</b>.</p>`
      ),
    };
  } catch (e) {
    console.error(e);
    return {
      statusCode: 500,
      headers: { "Content-Type": "text/html; charset=utf-8" },
      body: page("Could not send", "<p>Email failed. Check Gmail settings in Netlify.</p>"),
    };
  }
};
