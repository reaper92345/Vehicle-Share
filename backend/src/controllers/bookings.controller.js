const crypto = require("crypto");
const { pool } = require("../db/pool");
const { asyncHandler } = require("../utils/async-handler");
const { isNonEmptyString, parsePositiveInteger } = require("../utils/validation");
const { calculateDynamicQuote, calculateMobilizationCharge } = require("../utils/pricing");
const {
  resolveDeliveryPlace,
  getDrivingDistance,
  resolveEquipmentOrigin,
} = require("../services/maps.service");

const BOOKING_STATUSES = ["Pending", "Approved", "Active", "Completed", "Cancelled"];

function getBookingOverlapQuery() {
  return `
    SELECT id
    FROM bookings
    WHERE equipment_id = $1
      AND status IN ('Approved', 'Active')
      AND start_date <= $3
      AND end_date >= $2
  `;
}

function createHttpError(status, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  Object.assign(err, extra);
  return err;
}

async function prepareBookingItem(rawItem, batchReservations = []) {
  const {
    equipment_id,
    start_date,
    end_date,
    deployment_location,
    delivery_place_id,
    delivery_lat,
    delivery_lng,
  } = rawItem || {};

  if (!Number.isInteger(Number(equipment_id)) || Number(equipment_id) <= 0) {
    throw createHttpError(400, "equipment_id must be a positive integer.");
  }

  if (!start_date || !end_date || new Date(start_date) == "Invalid Date" || new Date(end_date) == "Invalid Date") {
    throw createHttpError(400, "start_date and end_date must be valid ISO dates.");
  }

  const start = new Date(`${start_date}T00:00:00.000Z`);
  const end = new Date(`${end_date}T00:00:00.000Z`);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    throw createHttpError(400, "end_date must be on or after start_date.");
  }

  const startStr = start.toISOString().slice(0, 10);
  const endStr = end.toISOString().slice(0, 10);

  let siteLocation = null;
  if (deployment_location !== undefined && deployment_location !== null && deployment_location !== "") {
    if (!isNonEmptyString(deployment_location, 250)) {
      throw createHttpError(400, "deployment_location must be 250 characters or fewer.");
    }
    siteLocation = deployment_location.trim();
  }

  const equipmentResult = await pool.query(
    `SELECT id, owner_id, category, price_per_day, is_available, title, location, latitude, longitude, COALESCE(quantity, 1) AS quantity
     FROM equipment
     WHERE id = $1`,
    [Number(equipment_id)]
  );

  if (equipmentResult.rowCount === 0) {
    throw createHttpError(404, `Equipment listing #${equipment_id} not found.`);
  }

  const equipment = equipmentResult.rows[0];
  if (!equipment.is_available) {
    throw createHttpError(409, `${equipment.title} is not currently available for booking.`);
  }

  const overlapResult = await pool.query(getBookingOverlapQuery(), [
    equipment.id,
    startStr,
    endStr,
  ]);

  const maxUnits = Math.max(1, Number(equipment.quantity) || 1);
  const inBatchOverlaps = batchReservations.filter(
    (r) => Number(r.equipmentId) === Number(equipment.id) && r.startStr <= endStr && r.endStr >= startStr
  ).length;

  if (overlapResult.rowCount + inBatchOverlaps >= maxUnits) {
    throw createHttpError(
      409,
      `All ${maxUnits} unit(s) of ${equipment.title} are already booked for ${startStr} to ${endStr}.`,
      { conflictingBookingIds: overlapResult.rows.map((row) => row.id) }
    );
  }

  const differenceInMs = end.getTime() - start.getTime();
  const dayCount = Math.max(1, Math.ceil(differenceInMs / (1000 * 60 * 60 * 24)) + 1);

  const dynamicQuote = calculateDynamicQuote({
    pricePerDay: equipment.price_per_day,
    rentalDays: dayCount,
    category: equipment.category,
  });

  let deliveryLat = null;
  let deliveryLng = null;
  let deliveryDistanceKm = null;
  let transportationFee = 0;

  const hasDeliveryCoords =
    delivery_lat !== undefined &&
    delivery_lng !== undefined &&
    delivery_lat !== null &&
    delivery_lng !== null &&
    delivery_lat !== "" &&
    delivery_lng !== "";

  if (siteLocation || delivery_place_id || hasDeliveryCoords) {
    try {
      const origin = resolveEquipmentOrigin(equipment);
      const destination = await resolveDeliveryPlace({
        placeId: delivery_place_id ? String(delivery_place_id).trim() : undefined,
        address: siteLocation || undefined,
        lat: delivery_lat,
        lng: delivery_lng,
      });
      const distance = await getDrivingDistance(origin, destination);
      const mobilization = calculateMobilizationCharge(distance.distanceKm, equipment.category);

      siteLocation = siteLocation || destination.formattedAddress || destination.address;
      deliveryLat = destination.lat;
      deliveryLng = destination.lng;
      deliveryDistanceKm = distance.distanceKm;
      transportationFee = mobilization.totalMobilization;
    } catch (err) {
      if (process.env.GOOGLE_MAPS_API_KEY || err.status === 422) {
        throw createHttpError(err.status || 422, err.message || "Unable to verify delivery location distance.");
      }
      console.warn("[Bookings] Delivery place could not be geocoded:", err.message);
    }
  }

  const totalPrice = dynamicQuote.algorithmTotal + transportationFee;

  return {
    equipmentId: equipment.id,
    equipmentTitle: equipment.title,
    maxUnits,
    startStr,
    endStr,
    totalPrice,
    siteLocation,
    deliveryLat,
    deliveryLng,
    deliveryDistanceKm,
    transportationFee,
  };
}

const createBooking = asyncHandler(async (req, res) => {
  if (req.user.userType !== "renter" && req.user.userType !== "both") {
    return res.status(403).json({ error: "Only renters can create booking requests." });
  }

  const body = req.body || {};
  if (!body.terms_accepted) {
    return res.status(400).json({ error: "You must accept the EquipShare Rental Agreement & Terms before submitting a booking." });
  }

  let prepared;
  try {
    prepared = await prepareBookingItem(body);
  } catch (err) {
    return res.status(err.status || 400).json({
      error: err.message,
      ...(err.conflictingBookingIds ? { conflictingBookingIds: err.conflictingBookingIds } : {}),
    });
  }

  const bookingResult = await pool.query(
    `INSERT INTO bookings (
       equipment_id,
       renter_id,
       start_date,
       end_date,
       total_price,
       status,
       payment_status,
       terms_accepted_at,
       deployment_location,
       delivery_latitude,
       delivery_longitude,
       delivery_distance_km,
       transportation_fee,
       booking_group_id
     )
     VALUES ($1, $2, $3, $4, $5, 'Pending', 'unpaid', NOW(), $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      prepared.equipmentId,
      req.user.id,
      prepared.startStr,
      prepared.endStr,
      prepared.totalPrice,
      prepared.siteLocation,
      prepared.deliveryLat,
      prepared.deliveryLng,
      prepared.deliveryDistanceKm,
      prepared.transportationFee,
      null,
    ]
  );

  return res.status(201).json({ booking: bookingResult.rows[0] });
});

const createBatchBookings = asyncHandler(async (req, res) => {
  if (req.user.userType !== "renter" && req.user.userType !== "both") {
    return res.status(403).json({ error: "Only renters can create booking requests." });
  }

  const { terms_accepted, items } = req.body || {};
  if (!terms_accepted) {
    return res.status(400).json({ error: "You must accept the EquipShare Rental Agreement & Terms before submitting bookings." });
  }

  if (!Array.isArray(items) || items.length === 0 || items.length > 20) {
    return res.status(400).json({ error: "items must be a non-empty array of 1 to 20 vehicles." });
  }

  const preparedItems = [];
  try {
    for (const item of items) {
      const prepared = await prepareBookingItem(item, preparedItems);
      preparedItems.push(prepared);
    }
  } catch (err) {
    return res.status(err.status || 400).json({
      error: err.message,
      ...(err.conflictingBookingIds ? { conflictingBookingIds: err.conflictingBookingIds } : {}),
    });
  }

  const bookingGroupId = preparedItems.length > 1 ? crypto.randomUUID() : null;
  const equipmentIds = [...new Set(preparedItems.map((p) => Number(p.equipmentId)))];

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Lock equipment rows to prevent concurrent overbooking of multi-unit listings
    await client.query(
      `SELECT id FROM equipment WHERE id = ANY($1::bigint[]) FOR UPDATE`,
      [equipmentIds]
    );

    const createdBookings = [];
    const committedInTx = [];

    for (const prepared of preparedItems) {
      const overlapResult = await client.query(getBookingOverlapQuery(), [
        prepared.equipmentId,
        prepared.startStr,
        prepared.endStr,
      ]);

      const inBatchOverlaps = committedInTx.filter(
        (r) => Number(r.equipmentId) === Number(prepared.equipmentId) && r.startStr <= prepared.endStr && r.endStr >= prepared.startStr
      ).length;

      if (overlapResult.rowCount + inBatchOverlaps >= prepared.maxUnits) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: `All ${prepared.maxUnits} unit(s) of ${prepared.equipmentTitle} are already booked for ${prepared.startStr} to ${prepared.endStr}.`,
          conflictingBookingIds: overlapResult.rows.map((row) => row.id),
        });
      }

      const insertResult = await client.query(
        `INSERT INTO bookings (
           equipment_id,
           renter_id,
           start_date,
           end_date,
           total_price,
           status,
           payment_status,
           terms_accepted_at,
           deployment_location,
           delivery_latitude,
           delivery_longitude,
           delivery_distance_km,
           transportation_fee,
           booking_group_id
         )
         VALUES ($1, $2, $3, $4, $5, 'Pending', 'unpaid', NOW(), $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          prepared.equipmentId,
          req.user.id,
          prepared.startStr,
          prepared.endStr,
          prepared.totalPrice,
          prepared.siteLocation,
          prepared.deliveryLat,
          prepared.deliveryLng,
          prepared.deliveryDistanceKm,
          prepared.transportationFee,
          bookingGroupId,
        ]
      );

      createdBookings.push(insertResult.rows[0]);
      committedInTx.push(prepared);
    }

    await client.query("COMMIT");
    return res.status(201).json({
      booking_group_id: bookingGroupId,
      bookings: createdBookings,
    });
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (_) {}
    throw err;
  } finally {
    client.release();
  }
});

const updateBookingStatus = asyncHandler(async (req, res) => {
  const bookingId = parsePositiveInteger(req.params.id);
  if (!bookingId) {
    return res.status(400).json({ error: "Booking id must be a positive integer." });
  }

  const { status, reason } = req.body || {};
  if (!status || !["Approved", "Cancelled"].includes(status)) {
    return res.status(400).json({ error: "status must be either Approved or Cancelled." });
  }

  const bookingResult = await pool.query(
    `SELECT b.id, b.status, b.equipment_id, e.owner_id, b.renter_id
     FROM bookings b
     JOIN equipment e ON e.id = b.equipment_id
     WHERE b.id = $1`,
    [bookingId]
  );

  if (bookingResult.rowCount === 0) {
    return res.status(404).json({ error: "Booking not found." });
  }

  const booking = bookingResult.rows[0];
  if (booking.owner_id !== req.user.id && req.user.userType !== "admin") {
    return res.status(403).json({ error: "Only the equipment owner can update booking status." });
  }

  if (booking.status !== "Pending") {
    return res.status(409).json({ error: "Only pending bookings can be approved or cancelled." });
  }

  const nextStatus = status === "Approved" ? "Approved" : "Cancelled";
  const updated = await pool.query(
    `UPDATE bookings
     SET status = $1, updated_at = NOW()
     WHERE id = $2
     RETURNING *`,
    [nextStatus, bookingId]
  );

  return res.status(200).json({
    booking: updated.rows[0],
    reason: isNonEmptyString(reason, 500) ? reason.trim() : undefined,
  });
});

const returnBooking = asyncHandler(async (req, res) => {
  const bookingId = parsePositiveInteger(req.params.id);
  if (!bookingId) {
    return res.status(400).json({ error: "Booking id must be a positive integer." });
  }

  const { return_notes } = req.body || {};

  const bookingResult = await pool.query(
    `SELECT b.id, b.status, b.payment_status, b.equipment_id, e.owner_id, b.renter_id, e.title AS equipment_title
     FROM bookings b
     JOIN equipment e ON e.id = b.equipment_id
     WHERE b.id = $1`,
    [bookingId]
  );

  if (bookingResult.rowCount === 0) {
    return res.status(404).json({ error: "Booking not found." });
  }

  const booking = bookingResult.rows[0];
  const isRenter = booking.renter_id === req.user.id;
  const isOwner = booking.owner_id === req.user.id;
  const isAdmin = req.user.userType === "admin";

  if (!isRenter && !isOwner && !isAdmin) {
    return res.status(403).json({ error: "Only the renter or equipment owner can mark the equipment as returned." });
  }

  if (booking.status !== "Active" && booking.status !== "Approved") {
    return res.status(409).json({ error: `Cannot return a booking that is currently ${booking.status}. Only Active or Approved rentals can be returned.` });
  }

  if (booking.payment_status !== "paid") {
    return res.status(409).json({ error: "Payment is required before this equipment can be returned." });
  }

  const updated = await pool.query(
    `UPDATE bookings
     SET status = 'Completed', updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [bookingId]
  );

  return res.status(200).json({
    message: "Equipment successfully marked as returned and rental completed.",
    booking: updated.rows[0],
    equipment_title: booking.equipment_title,
    return_notes: isNonEmptyString(return_notes, 500) ? return_notes.trim() : undefined,
  });
});

const getMyBookings = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT b.id, b.equipment_id, b.renter_id, b.start_date, b.end_date,
            b.total_price, b.status, b.payment_status, b.created_at, b.updated_at,
            b.terms_accepted_at, b.deployment_location,
            b.delivery_latitude, b.delivery_longitude, b.delivery_distance_km, b.transportation_fee,
            b.booking_group_id,
            e.title AS equipment_title, e.location, e.latitude AS equipment_latitude, e.longitude AS equipment_longitude,
            e.price_per_day, e.image_url, e.owner_id,
            u.full_name AS owner_name, u.email AS owner_email, u.phone_number AS owner_phone
     FROM bookings b
     JOIN equipment e ON e.id = b.equipment_id
     JOIN users u ON u.id = e.owner_id
     WHERE b.renter_id = $1
     ORDER BY b.created_at DESC`,
    [req.user.id]
  );
  return res.status(200).json({ bookings: rows });
});

const getOwnerDashboard = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT b.*, e.title AS equipment_title, e.location, e.price_per_day, e.image_url,
            u.full_name AS renter_name, u.email AS renter_email, u.phone_number AS renter_phone
     FROM bookings b
     JOIN equipment e ON e.id = b.equipment_id
     JOIN users u ON u.id = b.renter_id
     WHERE e.owner_id = $1
     ORDER BY b.created_at DESC`,
    [req.user.id]
  );
  return res.status(200).json({ bookings: rows });
});

const listAllBookings = asyncHandler(async (req, res) => {
  const { status, payment_status, from, to } = req.query;
  const conditions = [];
  const values = [];

  if (status) {
    if (status === "Paid") {
      conditions.push(`b.payment_status = 'paid'`);
    } else if (status === "Unpaid") {
      conditions.push(`b.payment_status <> 'paid'`);
    } else if (BOOKING_STATUSES.includes(status)) {
      values.push(status);
      conditions.push(`b.status = $${values.length}`);
    } else {
      return res.status(400).json({ error: "Invalid status filter." });
    }
  }
  if (payment_status) {
    if (!["paid", "unpaid"].includes(String(payment_status).toLowerCase())) {
      return res.status(400).json({ error: "payment_status must be paid or unpaid." });
    }
    values.push(String(payment_status).toLowerCase());
    conditions.push(`b.payment_status = $${values.length}`);
  }
  if (from) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from)) || Number.isNaN(new Date(`${from}T00:00:00.000Z`).getTime())) {
      return res.status(400).json({ error: "from must be a valid YYYY-MM-DD date." });
    }
    values.push(from);
    conditions.push(`b.start_date >= $${values.length}`);
  }
  if (to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(to)) || Number.isNaN(new Date(`${to}T00:00:00.000Z`).getTime())) {
      return res.status(400).json({ error: "to must be a valid YYYY-MM-DD date." });
    }
    values.push(to);
    conditions.push(`b.end_date <= $${values.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const { rows } = await pool.query(
    `SELECT b.*, e.title AS equipment_title, e.location, e.price_per_day, e.image_url,
            u.full_name AS renter_name, u.email AS renter_email, u.phone_number AS renter_phone,
            owner.full_name AS owner_name, owner.email AS owner_email, owner.phone_number AS owner_phone
     FROM bookings b
     JOIN equipment e ON e.id = b.equipment_id
     JOIN users u ON u.id = b.renter_id
     JOIN users owner ON owner.id = e.owner_id
     ${where}
     ORDER BY b.created_at DESC`,
    values
  );
  res.status(200).json({ bookings: rows });
});

const adminUpdateBooking = asyncHandler(async (req, res) => {
  const bookingId = parsePositiveInteger(req.params.id);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id." });
  }
  const { status, payment_status, deployment_location } = req.body || {};
  const fields = [];
  const values = [];

  if (status) {
    if (!BOOKING_STATUSES.includes(status)) {
      return res.status(400).json({ error: "Invalid booking status." });
    }
    fields.push(`status = $${values.length + 1}`);
    values.push(status);
  }
  if (payment_status) {
    if (!["paid", "unpaid"].includes(payment_status)) {
      return res.status(400).json({ error: "payment_status must be paid or unpaid." });
    }
    fields.push(`payment_status = $${values.length + 1}`);
    values.push(payment_status);
  }
  if (deployment_location !== undefined) {
    fields.push(`deployment_location = $${values.length + 1}`);
    values.push(deployment_location ? String(deployment_location).trim() : null);
  }
  if (fields.length === 0) {
    return res.status(400).json({ error: "No updatable fields provided." });
  }
  fields.push("updated_at = NOW()");
  values.push(bookingId);
  const { rows } = await pool.query(
    `UPDATE bookings SET ${fields.join(", ")} WHERE id = $${values.length} RETURNING *`,
    values
  );
  if (rows.length === 0) {
    return res.status(404).json({ error: "Booking not found." });
  }
  res.status(200).json({ booking: rows[0] });
});

const deleteBooking = asyncHandler(async (req, res) => {
  const bookingId = parsePositiveInteger(req.params.id);
  if (!bookingId) {
    return res.status(400).json({ error: "Invalid booking id." });
  }
  try {
    const result = await pool.query("DELETE FROM bookings WHERE id = $1 RETURNING id", [bookingId]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Booking not found." });
    }
    res.status(200).json({ message: "Booking deleted." });
  } catch (error) {
    if (error.code === "23503") {
      return res.status(409).json({ error: "Cannot delete booking because dependent reviews exist." });
    }
    throw error;
  }
});

module.exports = {
  createBooking,
  createBatchBookings,
  updateBookingStatus,
  returnBooking,
  getMyBookings,
  getOwnerDashboard,
  listAllBookings,
  adminUpdateBooking,
  deleteBooking,
};
