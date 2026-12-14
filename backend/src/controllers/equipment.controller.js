const { pool } = require("../db/pool");
const {
  EQUIPMENT_CATEGORIES,
  isNonEmptyString,
  isValidHttpUrl,
  parsePositiveInteger,
} = require("../utils/validation");
const { asyncHandler } = require("../utils/async-handler");
const {
  computeBoundingBox,
  getCoordinatesForLocation,
} = require("../utils/geo");

// Helper to normalize category strings (case‑insensitive)
function normalizeCategory(cat) {
  if (typeof cat !== 'string') return '';
  const lower = cat.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

const EQUIPMENT_FIELDS = {
  title: { column: "title", validate: (value) => isNonEmptyString(value, 160), required: true },
  category: {
    column: "category",
    validate: (value) => typeof value === 'string' && EQUIPMENT_CATEGORIES.has(value.toLowerCase()),
    required: true,
  },
  sub_category: {
    column: "sub_category",
    validate: (value) => isNonEmptyString(value, 100),
    required: true,
  },
  description: {
    column: "description",
    validate: (value) => typeof value === "string" && value.trim().length <= 5000,
    required: false,
  },
  price_per_day: {
    column: "price_per_day",
    validate: (value) => {
      const decimalValue = String(value);
      const price = typeof value === "number" ? value : Number(value);
      return (
        /^\d+(?:\.\d{1,2})?$/.test(decimalValue) &&
        Number.isFinite(price) &&
        price > 0 &&
        price <= 1_000_000_000
      );
    },
    required: true,
  },
  location: { column: "location", validate: (value) => isNonEmptyString(value, 200), required: true },
  image_url: {
    column: "image_url",
    validate: (value) => value === null || value === "" || isValidHttpUrl(value),
    required: false,
  },
  is_available: { column: "is_available", validate: (value) => typeof value === "boolean", required: false },
  quantity: {
    column: "quantity",
    validate: (value) => {
      const num = typeof value === "number" ? value : Number(value);
      return Number.isInteger(num) && num >= 1 && num <= 1000;
    },
    required: false,
  },
  latitude: {
    column: "latitude",
    validate: (value) => {
      if (value === null || value === undefined || value === "") return true;
      const num = Number(value);
      return !Number.isNaN(num) && num >= -90 && num <= 90;
    },
    required: false,
  },
  longitude: {
    column: "longitude",
    validate: (value) => {
      if (value === null || value === undefined || value === "") return true;
      const num = Number(value);
      return !Number.isNaN(num) && num >= -180 && num <= 180;
    },
    required: false,
  },
};

function validateEquipmentInput(body, partial) {
  const errors = [];

  for (const [field, definition] of Object.entries(EQUIPMENT_FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) {
      if (!partial && definition.required) {
        errors.push(`${field} is required.`);
      }
      continue;
    }

    if (!definition.validate(body[field])) {
      errors.push(`${field} is invalid.`);
    }
  }

  return errors;
}

const listEquipment = asyncHandler(async (req, res) => {
  const { category, location, search, lat, lng, radius_km, sort } = req.query;
  const limit = req.query.limit === undefined ? 20 : parsePositiveInteger(req.query.limit);
  const page = req.query.page === undefined ? 1 : parsePositiveInteger(req.query.page);

  if (limit === null || limit > 100 || page === null) {
    return res.status(400).json({ error: "limit must be 1-100 and page must be a positive integer." });
  }
  // Normalize category to proper case for DB enum (case‑insensitive)
  let normalizedCategory = category;
  if (category !== undefined) {
    const lower = category.toLowerCase();
    if (!EQUIPMENT_CATEGORIES.has(lower)) {
      return res.status(400).json({ error: "category must be Agriculture or Construction." });
    }
    // Convert to Enum case (first letter capitalized)
    normalizedCategory = lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  if (location !== undefined && !isNonEmptyString(location, 200)) {
    return res.status(400).json({ error: "location must be a non-empty string of 200 characters or fewer." });
  }
  if (search !== undefined && !isNonEmptyString(search, 200)) {
    return res.status(400).json({ error: "search must be a non-empty string of 200 characters or fewer." });
  }

  const conditions = ["e.is_available = TRUE"];
  const values = [];

  // 1. Standard text & category filters
  if (category !== undefined) {
    if (normalizedCategory !== undefined) {
      values.push(normalizedCategory);
      conditions.push(`e.category = $${values.length}`);
    }
  }
  if (location !== undefined) {
    values.push(`%${location.trim()}%`);
    conditions.push(`e.location ILIKE $${values.length}`);
  }
  if (search !== undefined) {
    const escapedSearch = search.trim().replace(/[\\%_]/g, "\\$&");
    values.push(`%${escapedSearch}%`);
    conditions.push(
      `(e.title ILIKE $${values.length} ESCAPE '\\' OR
        e.sub_category ILIKE $${values.length} ESCAPE '\\' OR
        e.description ILIKE $${values.length} ESCAPE '\\')`
    );
  }

  // 2. Geospatial Filtering & Calculation (Bounding Box + Haversine)
  const userLat = lat !== undefined && lat !== "" ? Number(lat) : null;
  const userLng = lng !== undefined && lng !== "" ? Number(lng) : null;
  const searchRadiusKm =
    radius_km !== undefined && radius_km !== ""
      ? Math.min(1000, Math.max(1, Number(radius_km)))
      : null;

  const hasGeoQuery =
    userLat !== null &&
    userLng !== null &&
    !Number.isNaN(userLat) &&
    !Number.isNaN(userLng) &&
    userLat >= -90 &&
    userLat <= 90 &&
    userLng >= -180 &&
    userLng <= 180;

  let distanceSelectExpr = "NULL AS distance_km";
  let orderByClause = "e.created_at DESC, e.id";

  if (hasGeoQuery) {
    // Parameterize userLat and userLng
    values.push(userLat);
    const latParam = `$${values.length}`;
    values.push(userLng);
    const lngParam = `$${values.length}`;

    // Haversine formula expression in kilometers using spherical trigonometry
    const haversineFormula = `(6371 * acos(
      least(1.0, greatest(-1.0,
        cos(radians(${latParam})) * cos(radians(e.latitude)) *
        cos(radians(e.longitude) - radians(${lngParam})) +
        sin(radians(${latParam})) * sin(radians(e.latitude))
      ))
    ))`;

    distanceSelectExpr = `ROUND((${haversineFormula})::numeric, 1) AS distance_km`;

    // A) Bounding Box Filter (Fast Preliminary SQL Spatial Filter)
    if (searchRadiusKm !== null && !Number.isNaN(searchRadiusKm)) {
      const box = computeBoundingBox(userLat, userLng, searchRadiusKm);
      values.push(box.minLat, box.maxLat, box.minLng, box.maxLng);
      const minLatIdx = values.length - 3;
      const maxLatIdx = values.length - 2;
      const minLngIdx = values.length - 1;
      const maxLngIdx = values.length;

      // 1st stage: Bounding box query (uses index on latitude, longitude)
      conditions.push(`e.latitude BETWEEN $${minLatIdx} AND $${maxLatIdx}`);
      conditions.push(`e.longitude BETWEEN $${minLngIdx} AND $${maxLngIdx}`);

      // 2nd stage: Precise spherical boundary filter
      values.push(searchRadiusKm);
      conditions.push(`${haversineFormula} <= $${values.length}`);
    }

    // Proximity sorting (default when lat & lng are supplied or sort=distance)
    if (sort === "distance" || sort === undefined || sort === "") {
      orderByClause = `${haversineFormula} ASC, e.id`;
    }
  }

  const filterValues = [...values];
  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total
     FROM equipment e
     WHERE ${conditions.join(" AND ")}`,
    filterValues
  );
  const total = countResult.rows[0]?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const offset = (page - 1) * limit;
  values.push(limit, offset);

  const { rows } = await pool.query(
    `SELECT e.id, e.owner_id, e.title, e.category, e.sub_category, e.description,
            e.price_per_day, e.location, e.latitude, e.longitude, e.image_url,
            e.is_available, COALESCE(e.quantity, 1) AS quantity, ${distanceSelectExpr}, e.created_at,
            u.full_name AS owner_name, u.email AS owner_email, u.phone_number AS owner_phone,
            rev.average_rating, COALESCE(rev.review_count, 0)::int AS review_count
     FROM equipment e
     JOIN users u ON u.id = e.owner_id
     LEFT JOIN (
       SELECT b.equipment_id,
              ROUND(AVG(r.rating)::numeric, 1)::float AS average_rating,
              COUNT(r.id)::int AS review_count
       FROM reviews r
       JOIN bookings b ON b.id = r.booking_id
       GROUP BY b.equipment_id
     ) rev ON rev.equipment_id = e.id
     WHERE ${conditions.join(" AND ")}
     ORDER BY ${orderByClause}
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values
  );

  return res.status(200).json({ equipment: rows, page, limit, total, totalPages });
});

const getEquipmentById = asyncHandler(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  if (!id) {
    return res.status(400).json({ error: "Equipment id must be a positive integer." });
  }

  const { rows } = await pool.query(
    `SELECT e.id, e.owner_id, e.title, e.category, e.sub_category, e.description,
            e.price_per_day, e.location, e.latitude, e.longitude, e.image_url, e.is_available, COALESCE(e.quantity, 1) AS quantity, e.created_at,
           u.full_name AS owner_name, u.email AS owner_email, u.phone_number AS owner_phone
     FROM equipment e
     JOIN users u ON u.id = e.owner_id
     WHERE e.id = $1`,
    [id]
  );

  if (rows.length === 0) {
    return res.status(404).json({ error: "Equipment listing not found." });
  }

  const bookedDatesResult = await pool.query(
    `SELECT start_date, end_date
     FROM bookings
     WHERE equipment_id = $1
       AND status IN ('Approved', 'Active')
       AND end_date >= CURRENT_DATE
     ORDER BY start_date ASC`,
    [id]
  );

  const equipment = {
    ...rows[0],
    booked_dates: bookedDatesResult.rows.map((b) => ({
      start_date: b.start_date instanceof Date ? b.start_date.toISOString().slice(0, 10) : String(b.start_date).slice(0, 10),
      end_date: b.end_date instanceof Date ? b.end_date.toISOString().slice(0, 10) : String(b.end_date).slice(0, 10),
    })),
  };

  return res.status(200).json({ equipment });
});

const listMyEquipment = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT e.id, e.owner_id, e.title, e.category, e.sub_category, e.description,
            e.price_per_day, e.location, e.latitude, e.longitude, e.image_url, e.is_available, COALESCE(e.quantity, 1) AS quantity, e.created_at
     FROM equipment e
     WHERE e.owner_id = $1
     ORDER BY e.created_at DESC, e.id`,
    [req.user.id]
  );
  return res.status(200).json({ equipment: rows });
});

const listAllEquipmentAdmin = asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT e.id, e.owner_id, e.title, e.category, e.sub_category, e.description,
            e.price_per_day, e.location, e.latitude, e.longitude, e.image_url, e.is_available, COALESCE(e.quantity, 1) AS quantity, e.created_at,
            u.full_name AS owner_name, u.email AS owner_email
     FROM equipment e
     JOIN users u ON u.id = e.owner_id
     ORDER BY e.created_at DESC, e.id`
  );
  return res.status(200).json({ equipment: rows });
});

const createEquipment = asyncHandler(async (req, res) => {
  if (req.user.userType !== "owner" && req.user.userType !== "both" && req.user.userType !== "admin") {
    return res.status(403).json({ error: "Only owners can create equipment listings." });
  }

  const body = req.body || {};
  const errors = validateEquipmentInput(body, false);
  if (errors.length > 0) {
    return res.status(400).json({ error: "Invalid equipment listing.", details: errors });
  }

  const quantity = body.quantity !== undefined ? Number(body.quantity) : 1;

  // Derive or parse latitude and longitude
  let latitude = body.latitude !== undefined && body.latitude !== null && body.latitude !== "" ? Number(body.latitude) : null;
  let longitude = body.longitude !== undefined && body.longitude !== null && body.longitude !== "" ? Number(body.longitude) : null;

  if (latitude === null || longitude === null) {
    const defaultCoords = getCoordinatesForLocation(body.location);
    if (defaultCoords) {
      latitude = defaultCoords.lat;
      longitude = defaultCoords.lng;
    }
  }

  const { rows } = await pool.query(
    `INSERT INTO equipment
       (owner_id, title, category, sub_category, description, price_per_day,
        location, latitude, longitude, image_url, is_available, quantity)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id, owner_id, title, category, sub_category, description,
               price_per_day, location, latitude, longitude, image_url, is_available, quantity, created_at`,
    [
      req.user.id,
      body.title.trim(),
      normalizeCategory(body.category),
      body.sub_category.trim(),
      body.description === undefined ? null : body.description.trim(),
      body.price_per_day,
      body.location.trim(),
      latitude,
      longitude,
      body.image_url ? body.image_url.trim() : null,
      body.is_available === undefined ? true : body.is_available,
      quantity,
    ]
  );

  return res.status(201).json({ equipment: rows[0] });
});

const updateEquipment = asyncHandler(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  if (!id) {
    return res.status(400).json({ error: "Equipment id must be a positive integer." });
  }

  const body = req.body || {};
  const fields = Object.keys(EQUIPMENT_FIELDS).filter((field) =>
    Object.prototype.hasOwnProperty.call(body, field)
  );
  if (fields.length === 0) {
    return res.status(400).json({ error: "Provide at least one supported field to update." });
  }

  const errors = validateEquipmentInput(body, true);
  if (errors.length > 0) {
    return res.status(400).json({ error: "Invalid equipment listing.", details: errors });
  }

  const values = fields.map((field) => {
    const value = body[field];
    if (field === "category" && typeof value === "string") {
      return normalizeCategory(value);
    }
    if (field === "quantity") {
      return Number(value);
    }
    if (field === "latitude" || field === "longitude") {
      return value !== null && value !== undefined && value !== "" ? Number(value) : null;
    }
    if (typeof value === "string") {
      return value.trim();
    }
    return value;
  });
  values.push(id, req.user.id);

  const assignments = fields.map((field, index) => `${EQUIPMENT_FIELDS[field].column} = $${index + 1}`);
  const { rows } = await pool.query(
    `UPDATE equipment
     SET ${assignments.join(", ")}
     WHERE id = $${values.length - 1} AND owner_id = $${values.length}
     RETURNING id, owner_id, title, category, sub_category, description,
               price_per_day, location, latitude, longitude, image_url, is_available, quantity, created_at`,
    values
  );

  if (rows.length === 0) {
    const existing = await pool.query("SELECT 1 FROM equipment WHERE id = $1", [id]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ error: "Equipment listing not found." });
    }
    return res.status(403).json({ error: "You can only update your own equipment listings." });
  }

  return res.status(200).json({ equipment: rows[0] });
});

const adminUpdateEquipment = asyncHandler(async (req, res) => {
  const id = parsePositiveInteger(req.params.id);
  if (!id) {
    return res.status(400).json({ error: "Equipment id must be a positive integer." });
  }

  const body = req.body || {};
  const fields = Object.keys(EQUIPMENT_FIELDS).filter((field) =>
    Object.prototype.hasOwnProperty.call(body, field)
  );
  if (fields.length === 0) {
    return res.status(400).json({ error: "Provide at least one supported field to update." });
  }

  const errors = validateEquipmentInput(body, true);
  if (errors.length > 0) {
    return res.status(400).json({ error: "Invalid equipment listing.", details: errors });
  }

  const values = fields.map((field) => {
    const value = body[field];
    if (field === "category" && typeof value === "string") {
      return normalizeCategory(value);
    }
    if (field === "quantity") {
      return Number(value);
    }
    if (field === "latitude" || field === "longitude") {
      return value !== null && value !== undefined && value !== "" ? Number(value) : null;
    }
    if (typeof value === "string") {
      return value.trim();
    }
    return value;
  });
  values.push(id);

  const assignments = fields.map((field, index) => `${EQUIPMENT_FIELDS[field].column} = $${index + 1}`);
  const { rows } = await pool.query(
    `UPDATE equipment
     SET ${assignments.join(", ")}
     WHERE id = $${values.length}
     RETURNING id, owner_id, title, category, sub_category, description,
               price_per_day, location, latitude, longitude, image_url, is_available, quantity, created_at`,
    values
  );

  if (rows.length === 0) {
    return res.status(404).json({ error: "Equipment listing not found." });
  }

  return res.status(200).json({ equipment: rows[0] });
});

const deleteEquipment = asyncHandler(async (req, res) => {
  const equipmentId = parsePositiveInteger(req.params.id);
  if (!equipmentId) {
    return res.status(400).json({ error: 'Invalid equipment id.' });
  }
  try {
    const result = await pool.query('DELETE FROM equipment WHERE id = $1 RETURNING id', [equipmentId]);
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Equipment not found.' });
    }
    res.status(200).json({ message: 'Equipment deleted.' });
  } catch (error) {
    if (error.code === '23503') {
      return res.status(409).json({ error: 'Cannot delete equipment that has existing bookings.' });
    }
    throw error;
  }
});

module.exports = {
  listEquipment,
  listMyEquipment,
  listAllEquipmentAdmin,
  getEquipmentById,
  createEquipment,
  updateEquipment,
  adminUpdateEquipment,
  deleteEquipment,
};
