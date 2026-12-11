const crypto = require("crypto");
const { pool } = require("../db/pool");
const { asyncHandler } = require("../utils/async-handler");
const QRCode = require("qrcode");
const { sendPaymentReceiptEmail, renderReceiptHtml, invoiceNumber } = require("../services/email.service");

const BOOKING_DETAIL_SQL = `
  SELECT b.*, e.title AS equipment_title, e.location, e.price_per_day, e.image_url, e.owner_id,
         renter.full_name AS renter_name, renter.email AS renter_email, renter.phone_number AS renter_phone,
         owner.full_name AS owner_name, owner.email AS owner_email, owner.phone_number AS owner_phone
  FROM bookings b
  JOIN equipment e ON e.id = b.equipment_id
  JOIN users renter ON renter.id = b.renter_id
  JOIN users owner ON owner.id = e.owner_id
  WHERE b.id = $1
`;

async function loadBookingDetail(bookingId) {
  const { rows } = await pool.query(BOOKING_DETAIL_SQL, [bookingId]);
  return rows[0] || null;
}

function canAccessBooking(req, booking) {
  if (!booking) return false;
  if (req.user.userType === "admin") return true;
  return booking.renter_id === req.user.id || booking.owner_id === req.user.id;
}

function isDemoHost(hostname) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.endsWith(".local") ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)
  );
}

function resolveScanOrigin(req) {
  const fallbackProto = req.headers["x-forwarded-proto"] || req.protocol;
  const fallback = `${fallbackProto}://${req.get("host")}`;
  try {
    const url = new URL(String(req.query.origin || ""));
    if ((url.protocol === "http:" || url.protocol === "https:") && isDemoHost(url.hostname)) {
      return url.origin;
    }
  } catch (_) {
    // Keep the API host when the page does not send a usable origin.
  }
  return fallback;
}

function signScanToken(bookingId) {
  const exp = Date.now() + 20 * 60 * 1000;
  const nonce = crypto.randomBytes(8).toString("hex");
  const payload = `${bookingId}.${exp}.${nonce}`;
  const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function readScanToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 4) return { error: "invalid" };
  const sig = parts.pop();
  const payload = parts.join(".");
  const expected = crypto.createHmac("sha256", process.env.JWT_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { error: "invalid" };
  }
  const [bookingIdRaw, expRaw] = payload.split(".");
  const bookingId = parseInt(bookingIdRaw, 10);
  if (!bookingId) return { error: "invalid" };
  if (Date.now() > Number(expRaw)) return { error: "expired" };
  return { bookingId };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function scanPage({ title, message, detail, ok }) {
  const accent = ok ? "#047857" : "#b45309";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; font-family: Georgia, "Times New Roman", serif; background: #f8fafc; color: #0f172a; }
    main { max-width: 28rem; margin: 12vh auto; padding: 2rem 1.5rem; background: #fff; border: 1px solid #e2e8f0; border-radius: 1.25rem; text-align: center; }
    h1 { margin: 0 0 0.75rem; font-size: 1.6rem; color: ${accent}; }
    p { margin: 0.4rem 0; line-height: 1.5; color: #334155; }
    strong { color: #0f172a; }
  </style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    <p>${message}</p>
    ${detail ? `<p>${detail}</p>` : ""}
    <p>You can return to EquipShare. That window will continue on its own.</p>
  </main>
</body>
</html>`;
}

async function settlePayment(booking) {
  if (booking.payment_status === "paid") {
    return { booking, invoiceNo: invoiceNumber(booking.id), alreadyPaid: true, email: { sent: false } };
  }
  if (!["Approved", "Active"].includes(booking.status)) {
    const error = new Error("Payment can only be completed for approved or active bookings.");
    error.status = 409;
    throw error;
  }

  const nextStatus = booking.status === "Approved" ? "Active" : booking.status;
  await pool.query(
    `UPDATE bookings
     SET payment_status = 'paid', status = $2, updated_at = NOW()
     WHERE id = $1`,
    [booking.id, nextStatus]
  );

  const updated = await loadBookingDetail(booking.id);
  let emailResult = { sent: false };
  try {
    emailResult = await sendPaymentReceiptEmail(updated);
  } catch (error) {
    console.error("[payments] Failed to send receipt email:", error);
    emailResult = { sent: false, error: "email_failed" };
  }

  return {
    booking: updated,
    invoiceNo: invoiceNumber(booking.id),
    alreadyPaid: false,
    email: {
      sent: Boolean(emailResult.sent),
      invoiceNo: emailResult.invoiceNo,
      previewUrl: emailResult.previewUrl,
      mode: emailResult.mode,
    },
  };
}

const generatePaymentQr = asyncHandler(async (req, res) => {
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id" });
  }

  const booking = await loadBookingDetail(bookingId);
  if (!booking) {
    return res.status(404).json({ error: "Booking not found" });
  }
  if (!canAccessBooking(req, booking)) {
    return res.status(403).json({ error: "You cannot access this payment." });
  }

  const amount = booking.total_price;
  const token = signScanToken(bookingId);
  const paymentUrl = `${resolveScanOrigin(req)}/api/payments/scan/${token}`;
  const qrDataUrl = await QRCode.toDataURL(paymentUrl, { margin: 1, width: 320 });
  res.status(200).json({ qrDataUrl, paymentUrl, amount, invoiceNo: invoiceNumber(bookingId) });
});

const scanPayment = asyncHandler(async (req, res) => {
  const parsed = readScanToken(req.params.token);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (parsed.error === "expired") {
    return res.status(410).send(scanPage({
      title: "QR code expired",
      message: "Generate a new payment code from your EquipShare booking and scan that one.",
      ok: false,
    }));
  }
  if (parsed.error) {
    return res.status(400).send(scanPage({
      title: "Invalid payment code",
      message: "This QR code cannot be used. Open your booking and generate a new one.",
      ok: false,
    }));
  }

  const booking = await loadBookingDetail(parsed.bookingId);
  if (!booking) {
    return res.status(404).send(scanPage({
      title: "Booking not found",
      message: "This payment code does not match an open rental.",
      ok: false,
    }));
  }

  try {
    const result = await settlePayment(booking);
    const amount = Number(result.booking.total_price || booking.total_price).toLocaleString();
    return res.status(200).send(scanPage({
      title: "Payment successful",
      message: `NPR ${escapeHtml(amount)} received for <strong>${escapeHtml(result.booking.equipment_title || booking.equipment_title)}</strong>.`,
      detail: `Receipt <strong>${escapeHtml(result.invoiceNo)}</strong>`,
      ok: true,
    }));
  } catch (error) {
    return res.status(error.status || 409).send(scanPage({
      title: "Payment not available",
      message: escapeHtml(error.message || "This booking cannot be paid right now."),
      ok: false,
    }));
  }
});

const paymentStatus = asyncHandler(async (req, res) => {
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id" });
  }

  const booking = await loadBookingDetail(bookingId);
  if (!booking) {
    return res.status(404).json({ error: "Booking not found" });
  }
  if (!canAccessBooking(req, booking)) {
    return res.status(403).json({ error: "You cannot access this payment." });
  }

  res.status(200).json({
    payment_status: booking.payment_status,
    status: booking.status,
    invoiceNo: invoiceNumber(bookingId),
    amount: booking.total_price,
  });
});

const confirmPayment = asyncHandler(async (req, res) => {
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id" });
  }

  const existing = await loadBookingDetail(bookingId);
  if (!existing) {
    return res.status(404).json({ error: "Booking not found" });
  }
  if (existing.renter_id !== req.user.id && req.user.userType !== "admin") {
    return res.status(403).json({ error: "Only the hire customer can confirm this payment." });
  }
  if (!["Approved", "Active"].includes(existing.status)) {
    return res.status(409).json({ error: "Payment can only be confirmed for approved or active bookings." });
  }

  const result = await settlePayment(existing);
  res.status(200).json({
    booking: result.booking,
    invoiceNo: result.invoiceNo,
    email: result.email,
  });
});

const resendReceipt = asyncHandler(async (req, res) => {
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id" });
  }
  const booking = await loadBookingDetail(bookingId);
  if (!booking) {
    return res.status(404).json({ error: "Booking not found" });
  }
  if (!canAccessBooking(req, booking)) {
    return res.status(403).json({ error: "You cannot access this receipt." });
  }
  if (booking.payment_status !== "paid") {
    return res.status(409).json({ error: "Receipt is available only after payment." });
  }

  const emailResult = await sendPaymentReceiptEmail(booking);
  res.status(200).json({
    ok: true,
    invoiceNo: emailResult.invoiceNo,
    email: { sent: Boolean(emailResult.sent), previewUrl: emailResult.previewUrl, mode: emailResult.mode },
  });
});

const downloadReceipt = asyncHandler(async (req, res) => {
  const bookingId = parseInt(req.params.id, 10);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id" });
  }
  const booking = await loadBookingDetail(bookingId);
  if (!booking) {
    return res.status(404).json({ error: "Booking not found" });
  }
  if (!canAccessBooking(req, booking)) {
    return res.status(403).json({ error: "You cannot access this receipt." });
  }
  if (booking.payment_status !== "paid") {
    return res.status(409).json({ error: "Receipt is available only after payment." });
  }

  const html = renderReceiptHtml(booking);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Disposition", `inline; filename="${invoiceNumber(bookingId)}.html"`);
  res.status(200).send(html);
});

module.exports = {
  generatePaymentQr,
  scanPayment,
  paymentStatus,
  confirmPayment,
  resendReceipt,
  downloadReceipt,
};
