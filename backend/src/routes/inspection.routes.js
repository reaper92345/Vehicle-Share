const express = require("express");
const {
  createInspection,
  getInspectionsForEquipment,
} = require("../controllers/inspections.controller");
const { requireAuth } = require("../middleware/auth.middleware");

const router = express.Router();

router.get("/equipment/:equipmentId", getInspectionsForEquipment);
router.post("/", requireAuth, createInspection);

module.exports = router;
