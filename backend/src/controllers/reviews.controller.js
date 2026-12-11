const { pool } = require("../db/pool");
const { asyncHandler } = require("../utils/async-handler");
const { parsePositiveInteger } = require("../utils/validation");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const createReview = asyncHandler(async (req, res) => {
  const { booking_id, rating, comment } = req.body || {};

  if (!Number.isInteger(Number(booking_id)) || Number(booking_id) <= 0) {
    return res.status(400).json({ error: "booking_id must be a positive integer." });
  }

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: "rating must be an integer between 1 and 5." });
  }

  const bookingResult = await pool.query(
    `SELECT b.id, b.renter_id, b.equipment_id, e.owner_id
     FROM bookings b
     JOIN equipment e ON e.id = b.equipment_id
     WHERE b.id = $1`,
    [booking_id]
  );

  if (bookingResult.rowCount === 0) {
    return res.status(404).json({ error: "Booking not found." });
  }

  const booking = bookingResult.rows[0];
  const isRenter = booking.renter_id === req.user.id;
  const isOwner = booking.owner_id === req.user.id;

  if (!isRenter && !isOwner) {
    return res.status(403).json({ error: "You can only review a booking in which you participated." });
  }

  const revieweeId = isRenter ? booking.owner_id : booking.renter_id;

  const existingReview = await pool.query(
    `SELECT id FROM reviews WHERE booking_id = $1 AND reviewer_id = $2`,
    [booking_id, req.user.id]
  );

  if (existingReview.rowCount > 0) {
    return res.status(409).json({ error: "You have already reviewed this booking." });
  }

  const insertResult = await pool.query(
    `INSERT INTO reviews (booking_id, reviewer_id, reviewee_id, rating, comment)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [booking_id, req.user.id, revieweeId, rating, comment || null]
  );

  return res.status(201).json({ review: insertResult.rows[0] });
});

const getReviewsForUser = asyncHandler(async (req, res) => {
  const userId = req.params.userId;
  if (typeof userId !== "string" || !UUID_RE.test(userId)) {
    return res.status(400).json({ error: "Invalid user id." });
  }
  const userExists = await pool.query(`SELECT id FROM users WHERE id = $1`, [userId]);
  if (userExists.rowCount === 0) {
    return res.status(404).json({ error: "User not found." });
  }

  const { rows } = await pool.query(
    `SELECT r.*, u.full_name AS reviewer_name
     FROM reviews r
     JOIN users u ON u.id = r.reviewer_id
     WHERE r.reviewee_id = $1
     ORDER BY r.created_at DESC`,
    [userId]
  );

  // Compute average rating and count
  const count = rows.length;
  const avg = count > 0 ? (rows.reduce((sum, r) => sum + r.rating, 0) / count).toFixed(1) : null;

  return res.status(200).json({ reviews: rows, count, average_rating: avg ? Number(avg) : null });
});

const getEquipmentReviews = asyncHandler(async (req, res) => {
  const equipmentId = parsePositiveInteger(req.params.equipmentId);
  if (!equipmentId) {
    return res.status(400).json({ error: "equipmentId must be a positive integer." });
  }

  const { rows } = await pool.query(
    `SELECT r.id, r.rating, r.comment, r.created_at, u.full_name AS reviewer_name
     FROM reviews r
     JOIN bookings b ON b.id = r.booking_id
     JOIN users u ON u.id = r.reviewer_id
     WHERE b.equipment_id = $1
     ORDER BY r.created_at DESC`,
    [equipmentId]
  );

  const count = rows.length;
  const avg = count > 0 ? (rows.reduce((sum, r) => sum + r.rating, 0) / count).toFixed(1) : null;

  return res.status(200).json({ reviews: rows, count, average_rating: avg ? Number(avg) : null });
});

module.exports = { createReview, getReviewsForUser, getEquipmentReviews };
