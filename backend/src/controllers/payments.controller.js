const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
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

function isLoopbackHost(hostname) {
  const h = String(hostname || "").trim().toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h === "0.0.0.0";
}

function detectDeviceLanIp() {
  const inDocker = fs.existsSync("/.dockerenv");
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (!addr || addr.family !== "IPv4" || addr.internal) continue;
      if (isLoopbackHost(addr.address)) continue;
      // Inside Docker containers, eth0 172.16-31.x.x is usually the virtual container bridge, unreachable from phones
      if (inDocker && /^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)) continue;
      if (/docker|veth|br-|wsl|vethernet/i.test(name)) continue;
      candidates.push({ name, address: addr.address });
    }
  }

  const preferred =
    candidates.find((c) => /^192\.168\./.test(c.address)) ||
    candidates.find((c) => /^10\./.test(c.address)) ||
    candidates[0];
  return preferred ? preferred.address : null;
}

function resolveScanOrigin(req) {
  const fallbackProto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const requestHost = req.get("host") || `localhost:${process.env.PORT || "4000"}`;
  const fallback = `${fallbackProto}://${requestHost}`;

  let port = process.env.PORT || "4000";
  try {
    const parsedHost = new URL(fallback);
    if (parsedHost.port) port = parsedHost.port;
  } catch (_) {}

  // 1. Honor explicit non-loopback ?origin= from browser (e.g. opened via LAN IP or user-specified IP)
  try {
    const url = new URL(String(req.query.origin || ""));
    if ((url.protocol === "http:" || url.protocol === "https:") && isDemoHost(url.hostname) && !isLoopbackHost(url.hostname)) {
      return url.origin;
    }
  } catch (_) {}

  // 2. Explicit QR_SCAN_ORIGIN override
  if (process.env.QR_SCAN_ORIGIN) {
    try {
      const configured = new URL(process.env.QR_SCAN_ORIGIN.trim());
      return configured.origin;
    } catch (_) {}
  }

  // 3. Explicit HOST_LAN_IP (set for Docker containers on Windows/macOS)
  const hostLanIp = String(process.env.HOST_LAN_IP || "").trim();
  if (hostLanIp && !isLoopbackHost(hostLanIp)) {
    return `${fallbackProto}://${hostLanIp}${port && port !== "80" && port !== "443" ? `:${port}` : ""}`;
  }

  // 4. Request Host header if already accessed via LAN IP
  try {
    const parsedReqHost = new URL(fallback);
    if (!isLoopbackHost(parsedReqHost.hostname) && isDemoHost(parsedReqHost.hostname)) {
      return fallback;
    }
  } catch (_) {}

  // 5. Auto-detect host device LAN IP via OS network interfaces (native Node / host network)
  const lanIp = detectDeviceLanIp();
  if (lanIp) {
    return `${fallbackProto}://${lanIp}${port && port !== "80" && port !== "443" ? `:${port}` : ""}`;
  }

  return fallback;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function signHmacToken(prefix, subject) {
  const exp = Date.now() + 20 * 60 * 1000;
  const nonce = crypto.randomBytes(8).toString("hex");
  const payload = prefix ? `${prefix}.${subject}.${exp}.${nonce}` : `${subject}.${exp}.${nonce}`;
  const sig = crypto.createHmac("sha256", process.env.JWT_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyHmacToken(token, expectedPrefix = null) {
  const parts = String(token || "").split(".");
  const expectedLength = expectedPrefix ? 5 : 4;
  if (parts.length !== expectedLength) return { error: "invalid" };
  const sig = parts.pop();
  const payload = parts.join(".");
  const expected = crypto.createHmac("sha256", process.env.JWT_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { error: "invalid" };
  }
  const tokens = payload.split(".");
  const prefix = expectedPrefix ? tokens.shift() : null;
  if (expectedPrefix && prefix !== expectedPrefix) {
    return { error: "invalid" };
  }
  const [subject, expRaw] = tokens;
  if (!subject) return { error: "invalid" };
  if (Date.now() > Number(expRaw)) return { error: "expired" };
  return { subject };
}

function signScanToken(bookingId) {
  return signHmacToken(null, bookingId);
}

function readScanToken(token) {
  const res = verifyHmacToken(token, null);
  if (res.error) return res;
  const bookingId = parseInt(res.subject, 10);
  if (!bookingId) return { error: "invalid" };
  return { bookingId };
}

function signGroupScanToken(groupId) {
  return signHmacToken("grp", groupId);
}

function readGroupScanToken(token) {
  const res = verifyHmacToken(token, "grp");
  if (res.error) return res;
  if (!UUID_PATTERN.test(res.subject)) return { error: "invalid" };
  return { groupId: res.subject };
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
  const scanOrigin = resolveScanOrigin(req);
  const paymentUrl = `${scanOrigin}/api/payments/scan/${token}`;
  let detectedHost = "";
  let isLocalhost = false;
  try {
    const parsed = new URL(scanOrigin);
    detectedHost = parsed.hostname;
    isLocalhost = isLoopbackHost(parsed.hostname);
  } catch (_) {}
  const qrDataUrl = await QRCode.toDataURL(paymentUrl, { margin: 1, width: 320 });
  res.status(200).json({
    qrDataUrl,
    paymentUrl,
    amount,
    invoiceNo: invoiceNumber(bookingId),
    detectedHost,
    isLocalhost,
  });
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

const GROUP_BOOKINGS_SQL = `
  SELECT b.*, e.title AS equipment_title, e.location, e.price_per_day, e.image_url, e.owner_id,
         renter.full_name AS renter_name, renter.email AS renter_email, renter.phone_number AS renter_phone,
         owner.full_name AS owner_name, owner.email AS owner_email, owner.phone_number AS owner_phone
  FROM bookings b
  JOIN equipment e ON e.id = b.equipment_id
  JOIN users renter ON renter.id = b.renter_id
  JOIN users owner ON owner.id = e.owner_id
  WHERE b.booking_group_id = $1
  ORDER BY b.id ASC
`;

async function loadGroupBookings(groupId) {
  const { rows } = await pool.query(GROUP_BOOKINGS_SQL, [groupId]);
  return rows;
}

function rowsForRenter(req, rows) {
  if (req.user.userType === "admin") return rows;
  return rows.filter((b) => b.renter_id === req.user.id);
}

const generateGroupPaymentQr = asyncHandler(async (req, res) => {
  const groupId = String(req.params.groupId || "").trim();
  if (!UUID_PATTERN.test(groupId)) {
    return res.status(400).json({ error: "Invalid booking group id." });
  }

  const rows = await loadGroupBookings(groupId);
  if (rows.length === 0) {
    return res.status(404).json({ error: "Booking group not found." });
  }

  const owned = rowsForRenter(req, rows);
  if (owned.length === 0) {
    return res.status(403).json({ error: "You cannot access payments for this booking group." });
  }

  const payable = owned.filter((b) => b.payment_status !== "paid" && ["Approved", "Active"].includes(b.status));
  if (payable.length === 0) {
    return res.status(409).json({ error: "No approved unpaid bookings are ready for payment in this group." });
  }

  const amount = payable.reduce((sum, b) => sum + (Number(b.total_price) || 0), 0);
  const token = signGroupScanToken(groupId);
  const scanOrigin = resolveScanOrigin(req);
  const paymentUrl = `${scanOrigin}/api/payments/group/scan/${token}`;
  let detectedHost = "";
  let isLocalhost = false;
  try {
    const parsed = new URL(scanOrigin);
    detectedHost = parsed.hostname;
    isLocalhost = isLoopbackHost(parsed.hostname);
  } catch (_) {}

  const qrDataUrl = await QRCode.toDataURL(paymentUrl, { margin: 1, width: 320 });
  return res.status(200).json({
    qrDataUrl,
    paymentUrl,
    amount,
    payableCount: payable.length,
    bookingIds: payable.map((b) => b.id),
    detectedHost,
    isLocalhost,
  });
});

const scanGroupPayment = asyncHandler(async (req, res) => {
  const parsed = readGroupScanToken(req.params.token);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  if (parsed.error === "expired") {
    return res.status(410).send(scanPage({
      title: "QR code expired",
      message: "Generate a new group payment code from your EquipShare bookings and scan that one.",
      ok: false,
    }));
  }
  if (parsed.error) {
    return res.status(400).send(scanPage({
      title: "Invalid payment code",
      message: "This QR code cannot be used. Open your bookings and generate a new one.",
      ok: false,
    }));
  }

  const rows = await loadGroupBookings(parsed.groupId);
  if (rows.length === 0) {
    return res.status(404).send(scanPage({
      title: "Booking group not found",
      message: "This payment code does not match an open multi-vehicle booking.",
      ok: false,
    }));
  }

  const payable = rows.filter((b) => b.payment_status !== "paid" && ["Approved", "Active"].includes(b.status));
  if (payable.length === 0) {
    const alreadyPaidCount = rows.filter((b) => b.payment_status === "paid").length;
    if (alreadyPaidCount > 0) {
      return res.status(200).send(scanPage({
        title: "Payment already completed",
        message: `${alreadyPaidCount} approved vehicle(s) in this order are already marked as paid.`,
        ok: true,
      }));
    }
    return res.status(409).send(scanPage({
      title: "Payment not available",
      message: "No approved unpaid vehicles are ready for payment in this group yet.",
      ok: false,
    }));
  }

  const payableIds = payable.map((b) => b.id);
  const client = await pool.connect();
  let settledRows = [];
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      `UPDATE bookings
       SET payment_status = 'paid',
           status = CASE WHEN status = 'Approved' THEN 'Active'::booking_status ELSE status END,
           updated_at = NOW()
       WHERE id = ANY($1::bigint[])
         AND booking_group_id = $2
         AND payment_status <> 'paid'
         AND status IN ('Approved', 'Active')
       RETURNING id, total_price`,
      [payableIds, parsed.groupId]
    );
    await client.query("COMMIT");
    settledRows = updated.rows;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (_) {}
    return res.status(500).send(scanPage({
      title: "Payment not completed",
      message: "The group payment could not be recorded. Generate a new code and try again.",
      ok: false,
    }));
  } finally {
    client.release();
  }

  if (settledRows.length === 0) {
    return res.status(200).send(scanPage({
      title: "Payment already completed",
      message: "These approved vehicles are already marked as paid.",
      ok: true,
    }));
  }

  let paidTotal = 0;
  const invoices = [];
  for (const row of settledRows) {
    paidTotal += Number(row.total_price || 0);
    const invoiceNo = invoiceNumber(row.id);
    invoices.push(invoiceNo);
    try {
      const detail = await loadBookingDetail(row.id);
      if (detail) await sendPaymentReceiptEmail(detail);
    } catch (error) {
      console.error("[payments] Failed to send group receipt email:", error);
    }
  }

  return res.status(200).send(scanPage({
    title: "Multi-vehicle payment successful",
    message: `NPR ${escapeHtml(paidTotal.toLocaleString())} received for <strong>${settledRows.length} vehicle(s)</strong>.`,
    detail: `Receipts: <strong>${escapeHtml(invoices.join(", "))}</strong>`,
    ok: true,
  }));
});

const groupPaymentStatus = asyncHandler(async (req, res) => {
  const groupId = String(req.params.groupId || "").trim();
  if (!UUID_PATTERN.test(groupId)) {
    return res.status(400).json({ error: "Invalid booking group id." });
  }

  const rows = await loadGroupBookings(groupId);
  if (rows.length === 0) {
    return res.status(404).json({ error: "Booking group not found." });
  }
  const owned = rowsForRenter(req, rows);
  if (owned.length === 0) {
    return res.status(403).json({ error: "You cannot access this booking group." });
  }

  const unpaidApproved = owned.filter((b) => b.payment_status !== "paid" && ["Approved", "Active"].includes(b.status));
  const paidCount = owned.filter((b) => b.payment_status === "paid").length;

  return res.status(200).json({
    groupId,
    totalCount: owned.length,
    paidCount,
    unpaidApprovedCount: unpaidApproved.length,
    bookings: owned.map((b) => ({
      id: b.id,
      status: b.status,
      payment_status: b.payment_status,
      total_price: b.total_price,
      invoiceNo: invoiceNumber(b.id),
    })),
  });
});

module.exports = {
  generatePaymentQr,
  scanPayment,
  paymentStatus,
  confirmPayment,
  resendReceipt,
  downloadReceipt,
  generateGroupPaymentQr,
  scanGroupPayment,
  groupPaymentStatus,
};
