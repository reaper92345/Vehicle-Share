const jwt = require("jsonwebtoken");
const { pool } = require("../db/pool");

async function requireAuth(req, res, next) {
  const authorization = req.get("authorization");
  const match = authorization && authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ error: "Authentication is required." });
  }

  try {
    const payload = jwt.verify(match[1], process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });

    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.sub !== "string" ||
      typeof payload.userType !== "string"
    ) {
      return res.status(401).json({ error: "Invalid or expired token." });
    }

    // Verify user still exists and has not been disabled
    const userRes = await pool.query(
      `SELECT id, user_type, is_disabled FROM users WHERE id = $1`,
      [payload.sub]
    );

    if (userRes.rowCount === 0) {
      return res.status(401).json({ error: "User account no longer exists." });
    }

    if (userRes.rows[0].is_disabled) {
      return res.status(403).json({ error: "Your account has been suspended or deactivated. Contact support." });
    }

    req.user = { id: payload.sub, userType: userRes.rows[0].user_type || payload.userType };
    return next();
  } catch (_error) {
    return res.status(401).json({ error: "Invalid or expired token." });
  }
}

module.exports = { requireAuth };
