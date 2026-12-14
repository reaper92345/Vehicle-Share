const express = require("express");
const { createBooking, createBatchBookings, updateBookingStatus, returnBooking, getMyBookings, getOwnerDashboard } = require("../controllers/bookings.controller");
const { requireAuth } = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/me", requireAuth, getMyBookings);
router.post("/", requireAuth, createBooking);
router.post("/batch", requireAuth, createBatchBookings);
router.patch("/:id/status", requireAuth, updateBookingStatus);
router.post("/:id/return", requireAuth, returnBooking);
router.patch("/:id/return", requireAuth, returnBooking);
router.get("/owner/dashboard", requireAuth, getOwnerDashboard);

module.exports = router;
