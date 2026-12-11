const { pool } = require("../db/pool");
const { asyncHandler } = require("../utils/async-handler");
const { parsePositiveInteger } = require("../utils/validation");

const createInspection = asyncHandler(async (req, res) => {
  const {
    equipment_id,
    inspection_type = "pre_rental",
    engine_hours = 0.0,
    fuel_level = "100%",
    overall_condition = "Operational",
    checklist_passed = true,
    notes,
  } = req.body || {};

  const equipId = equipment_id !== undefined && equipment_id !== null ? parsePositiveInteger(String(equipment_id)) : null;
  if (!equipId) {
    return res.status(400).json({ error: "equipment_id must be a positive integer." });
  }

  // Check equipment exists
  const equipCheck = await pool.query(`SELECT id, owner_id FROM equipment WHERE id = $1`, [equipId]);
  if (equipCheck.rowCount === 0) {
    return res.status(404).json({ error: "Equipment not found." });
  }

  // Ensure owner or admin or active renter can log an inspection
  const equip = equipCheck.rows[0];
  const isOwner = equip.owner_id === req.user.id;
  const isAdmin = req.user.userType === "admin";
  if (!isOwner && !isAdmin) {
    // Check if user is active renter
    const renterCheck = await pool.query(
      `SELECT id FROM bookings WHERE equipment_id = $1 AND renter_id = $2 AND status IN ('Approved', 'Active')`,
      [equipId, req.user.id]
    );
    if (renterCheck.rowCount === 0) {
      return res.status(403).json({ error: "Only the equipment owner, current renter, or admin can log inspections." });
    }
  }

  const { rows } = await pool.query(
    `INSERT INTO equipment_inspections (
      equipment_id, inspector_id, inspection_type, engine_hours, fuel_level,
      overall_condition, checklist_passed, notes
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    RETURNING *`,
    [
      equipId,
      req.user.id,
      String(inspection_type).slice(0, 50),
      Number(engine_hours) || 0.0,
      String(fuel_level).slice(0, 20),
      String(overall_condition).slice(0, 30),
      Boolean(checklist_passed),
      notes ? String(notes).slice(0, 1000) : null,
    ]
  );

  return res.status(201).json({ inspection: rows[0] });
});

const getInspectionsForEquipment = asyncHandler(async (req, res) => {
  const equipId = parsePositiveInteger(req.params.equipmentId);
  if (!equipId) {
    return res.status(400).json({ error: "equipmentId must be a positive integer." });
  }

  const { rows } = await pool.query(
    `SELECT i.*, u.full_name AS inspector_name, u.email AS inspector_email
     FROM equipment_inspections i
     JOIN users u ON u.id = i.inspector_id
     WHERE i.equipment_id = $1
     ORDER BY i.created_at DESC`,
    [equipId]
  );

  return res.status(200).json({ inspections: rows, count: rows.length });
});

module.exports = {
  createInspection,
  getInspectionsForEquipment,
};
