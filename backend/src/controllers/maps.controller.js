const { pool } = require("../db/pool");
const { asyncHandler } = require("../utils/async-handler");
const { isNonEmptyString } = require("../utils/validation");
const { calculateMobilizationCharge } = require("../utils/pricing");
const {
  autocompletePlaces,
  resolveDeliveryPlace,
  getDrivingDistance,
  resolveEquipmentOrigin,
} = require("../services/maps.service");

const getAutocomplete = asyncHandler(async (req, res) => {
  const input = String(req.query.input || "").trim();
  if (input.length < 2 || input.length > 200) {
    return res.status(200).json({ predictions: [], source: "none" });
  }

  const result = await autocompletePlaces(input);
  return res.status(200).json(result);
});

const getDeliveryQuote = asyncHandler(async (req, res) => {
  const { equipment_id, address, place_id, lat, lng } = req.body || {};

  if (!Number.isInteger(Number(equipment_id)) || Number(equipment_id) <= 0) {
    return res.status(400).json({ error: "equipment_id must be a positive integer." });
  }

  const hasAddress = isNonEmptyString(address, 250);
  const hasPlaceId = isNonEmptyString(place_id, 250);
  const hasCoords = lat !== undefined && lng !== undefined && lat !== "" && lng !== "";

  if (!hasAddress && !hasPlaceId && !hasCoords) {
    return res.status(400).json({ error: "Please provide a delivery place or address." });
  }

  const equipmentResult = await pool.query(
    `SELECT id, title, category, location, latitude, longitude
     FROM equipment
     WHERE id = $1`,
    [Number(equipment_id)]
  );

  if (equipmentResult.rowCount === 0) {
    return res.status(404).json({ error: "Equipment listing not found." });
  }

  const equipment = equipmentResult.rows[0];
  const origin = resolveEquipmentOrigin(equipment);
  const destination = await resolveDeliveryPlace({
    placeId: hasPlaceId ? place_id.trim() : undefined,
    address: hasAddress ? address.trim() : undefined,
    lat,
    lng,
  });

  const distance = await getDrivingDistance(origin, destination);
  const mobilization = calculateMobilizationCharge(distance.distanceKm, equipment.category);

  return res.status(200).json({
    origin,
    destination: {
      address: destination.address,
      formattedAddress: destination.formattedAddress || destination.address,
      placeId: destination.placeId || null,
      lat: destination.lat,
      lng: destination.lng,
    },
    distance_km: distance.distanceKm,
    distance_text: distance.distanceText,
    duration_seconds: distance.durationSeconds,
    duration_text: distance.durationText,
    mobilization,
    source: distance.source === "google_maps" && destination.source === "google_maps"
      ? "google_maps"
      : distance.source,
    warning: distance.warning || null,
  });
});

module.exports = {
  getAutocomplete,
  getDeliveryQuote,
};
