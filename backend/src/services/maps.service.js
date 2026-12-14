const {
  NEPAL_CITY_COORDINATES,
  calculateHaversineDistanceKm,
} = require("../utils/geo");

const GOOGLE_MAPS_API_BASE = "https://maps.googleapis.com/maps/api";
const NOMINATIM_API_BASE = "https://nominatim.openstreetmap.org";
const OSRM_API_BASE = "https://router.project-osrm.org";
const OSM_USER_AGENT = "EquipShare/1.0 (heavy-equipment-rental-marketplace)";
const CACHE_TTL_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const ROAD_TORTUOSITY_FACTOR = 1.38;

const DEFAULT_ORIGIN = {
  name: "EquipShare Central Heavy Depot (Jagati)",
  lat: 27.6698,
  lng: 85.4385,
};

const FALLBACK_SITES = [
  { name: "Kathmandu Ring Road Project Site", district: "Kathmandu", lat: 27.7172, lng: 85.3240 },
  { name: "Nagdhunga Tunnel Bypass Project", district: "Dhading / Kathmandu", lat: 27.7089, lng: 85.1950 },
  { name: "Pokhara Ring Road & Highway Expansion", district: "Kaski", lat: 28.2096, lng: 83.9856 },
  { name: "Narayanghat-Mugling Road Widening", district: "Chitwan", lat: 27.6934, lng: 84.4300 },
  { name: "Hetauda Industrial Corridor", district: "Makwanpur", lat: 27.4287, lng: 85.0328 },
  { name: "Bhairahawa Airport Cargo Link", district: "Rupandehi", lat: 27.5045, lng: 83.4500 },
  { name: "Biratnagar SEZ Commercial Hub", district: "Morang", lat: 26.4525, lng: 87.2718 },
  { name: "Birendranagar Highway Depot", district: "Surkhet", lat: 28.6019, lng: 81.6338 },
  ...Object.entries(NEPAL_CITY_COORDINATES).map(([city, coords]) => ({
    name: `${city.charAt(0).toUpperCase() + city.slice(1)}, Nepal`,
    district: city.charAt(0).toUpperCase() + city.slice(1),
    lat: coords.lat,
    lng: coords.lng,
  })),
];

const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (cache.size > 500) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function getApiKey() {
  return String(process.env.GOOGLE_MAPS_API_KEY || "").trim();
}

function getCountryRestriction() {
  return String(process.env.GOOGLE_MAPS_COUNTRY_RESTRICTION || "np").trim().toLowerCase();
}

async function fetchJsonWithTimeout(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", ...headers },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleJson(endpoint, params) {
  const apiKey = getApiKey();
  if (!apiKey) {
    return null;
  }

  const url = new URL(`${GOOGLE_MAPS_API_BASE}${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") {
      url.searchParams.set(k, String(v));
    }
  }
  url.searchParams.set("key", apiKey);

  return await fetchJsonWithTimeout(url.toString());
}

async function fetchNominatimSearch(query, limit = 6) {
  const country = getCountryRestriction();
  const url = new URL(`${NOMINATIM_API_BASE}/search`);
  url.searchParams.set("q", String(query).trim());
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", String(limit));
  if (country) {
    url.searchParams.set("countrycodes", country);
  }

  const rows = await fetchJsonWithTimeout(url.toString(), {
    "User-Agent": OSM_USER_AGENT,
    "Accept-Language": "en",
  });

  if (!Array.isArray(rows)) return [];

  return rows
    .filter((item) => Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lon)))
    .map((item) => {
      const displayName = String(item.display_name || "").trim();
      const parts = displayName.split(",").map((p) => p.trim()).filter(Boolean);
      const mainText = String(item.name || parts[0] || displayName).trim();
      const secondaryParts = parts.filter((p, idx) => idx > 0 || p.toLowerCase() !== mainText.toLowerCase());
      return {
        place_id: `osm:${item.osm_type || "node"}:${item.osm_id || `${item.lat},${item.lon}`}`,
        description: displayName,
        main_text: mainText,
        secondary_text: secondaryParts.slice(0, 3).join(", "),
        lat: Number(item.lat),
        lng: Number(item.lon),
      };
    });
}

function formatDurationText(durationSeconds) {
  const totalMinutes = Math.max(1, Math.round(Number(durationSeconds) / 60));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours} hr ${mins} min` : `${mins} min`;
}

function matchFallbackSite(query) {
  const normalized = String(query || "").trim().toLowerCase();
  if (!normalized) return null;

  const directSite = FALLBACK_SITES.find(
    (s) =>
      s.name.toLowerCase().includes(normalized) ||
      s.district.toLowerCase().includes(normalized) ||
      normalized.includes(s.district.toLowerCase())
  );
  if (directSite) return directSite;

  for (const [city, coords] of Object.entries(NEPAL_CITY_COORDINATES)) {
    if (normalized.includes(city)) {
      return {
        name: query.trim(),
        district: city.charAt(0).toUpperCase() + city.slice(1),
        lat: coords.lat,
        lng: coords.lng,
      };
    }
  }

  return null;
}

function formatFallbackDistance(origin, destination, warning) {
  const straightLineKm = calculateHaversineDistanceKm(
    origin.lat,
    origin.lng,
    destination.lat,
    destination.lng
  );
  const roadKm = straightLineKm < 1 ? 5 : Math.max(1, Math.round(straightLineKm * ROAD_TORTUOSITY_FACTOR * 10) / 10);
  const estimatedHours = roadKm / 35; // Nepal highway average ~35 km/h for heavy carriers
  const durationMinutes = Math.max(10, Math.round(estimatedHours * 60));
  const hours = Math.floor(durationMinutes / 60);
  const mins = durationMinutes % 60;
  const durationText = hours > 0 ? `${hours} hr ${mins} min` : `${mins} min`;

  return {
    distanceKm: roadKm,
    distanceText: `${roadKm} km (est.)`,
    durationSeconds: durationMinutes * 60,
    durationText: `${durationText} (est.)`,
    source: "fallback_estimate",
    warning,
  };
}

/**
 * Autocomplete place suggestions for the delivery location input.
 */
async function autocompletePlaces(input) {
  const trimmed = String(input || "").trim();
  if (trimmed.length < 2) {
    return { predictions: [], source: getApiKey() ? "google_maps" : "fallback_estimate" };
  }

  const cacheKey = `ac:${trimmed.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const apiKey = getApiKey();
  const country = getCountryRestriction();

  if (apiKey) {
    try {
      const data = await fetchGoogleJson("/place/autocomplete/json", {
        input: trimmed,
        components: country ? `country:${country}` : undefined,
      });

      if (data && (data.status === "OK" || data.status === "ZERO_RESULTS")) {
        const predictions = (data.predictions || []).map((item) => ({
          place_id: item.place_id,
          description: item.description,
          main_text: item.structured_formatting?.main_text || item.description,
          secondary_text: item.structured_formatting?.secondary_text || "",
        }));
        const result = { predictions, source: "google_maps" };
        setCached(cacheKey, result);
        return result;
      }
      console.warn("[Maps] Autocomplete non-OK status:", data?.status, data?.error_message);
    } catch (error) {
      console.warn("[Maps] Autocomplete error, trying OpenStreetMap Nominatim:", error.message);
    }
  }

  // Free OpenStreetMap Nominatim fallback (no API key required)
  try {
    const osmPredictions = await fetchNominatimSearch(trimmed, 6);
    if (osmPredictions.length > 0) {
      const result = { predictions: osmPredictions, source: "openstreetmap" };
      setCached(cacheKey, result);
      return result;
    }
  } catch (error) {
    console.warn("[Maps] Nominatim autocomplete failed, using local city matches:", error.message);
  }

  const lower = trimmed.toLowerCase();
  const predictions = FALLBACK_SITES.filter(
    (s) => s.name.toLowerCase().includes(lower) || s.district.toLowerCase().includes(lower)
  )
    .slice(0, 6)
    .map((s) => ({
      place_id: `fallback:${s.lat},${s.lng}`,
      description: s.name,
      main_text: s.name,
      secondary_text: s.district,
      lat: s.lat,
      lng: s.lng,
    }));

  return {
    predictions,
    source: predictions.length > 0 ? "fallback_estimate" : "openstreetmap",
  };
}

/**
 * Resolve a delivery destination (from place_id, coordinates, or free-text address).
 */
async function resolveDeliveryPlace({ placeId, address, lat, lng }) {
  const hasCoords =
    lat !== undefined &&
    lng !== undefined &&
    lat !== null &&
    lng !== null &&
    lat !== "" &&
    lng !== "" &&
    Number.isFinite(Number(lat)) &&
    Number.isFinite(Number(lng)) &&
    Number(lat) >= -90 &&
    Number(lat) <= 90 &&
    Number(lng) >= -180 &&
    Number(lng) <= 180;

  const apiKey = getApiKey();
  const country = getCountryRestriction();
  const isFallbackPlaceId = placeId && String(placeId).startsWith("fallback:");
  const isOsmPlaceId = placeId && String(placeId).startsWith("osm:");
  const cleanPlaceId = placeId && !isFallbackPlaceId ? String(placeId).trim() : null;
  const cleanAddress = address ? String(address).trim() : "";

  if (hasCoords && address) {
    return {
      address: cleanAddress,
      placeId: cleanPlaceId,
      lat: Number(lat),
      lng: Number(lng),
      source: isFallbackPlaceId
        ? "fallback_estimate"
        : isOsmPlaceId || !apiKey
        ? "openstreetmap"
        : "google_maps",
    };
  }

  const cacheKey = `resolve:${cleanPlaceId || cleanAddress.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  if (apiKey && cleanPlaceId) {
    try {
      const data = await fetchGoogleJson("/place/details/json", {
        place_id: cleanPlaceId,
        fields: "formatted_address,geometry,name,place_id",
      });
      if (data?.status === "OK" && data.result?.geometry?.location) {
        const resolved = {
          address: cleanAddress || data.result.formatted_address || data.result.name,
          formattedAddress: data.result.formatted_address || data.result.name,
          placeId: data.result.place_id || cleanPlaceId,
          lat: data.result.geometry.location.lat,
          lng: data.result.geometry.location.lng,
          source: "google_maps",
        };
        setCached(cacheKey, resolved);
        return resolved;
      }
    } catch (error) {
      console.warn("[Maps] Place details error:", error.message);
    }
  }

  if (apiKey && cleanAddress) {
    try {
      const data = await fetchGoogleJson("/geocode/json", {
        address: cleanAddress,
        components: country ? `country:${country.toUpperCase()}` : undefined,
      });
      if (data?.status === "OK" && data.results?.[0]?.geometry?.location) {
        const first = data.results[0];
        const resolved = {
          address: cleanAddress,
          formattedAddress: first.formatted_address || cleanAddress,
          placeId: first.place_id || cleanPlaceId,
          lat: first.geometry.location.lat,
          lng: first.geometry.location.lng,
          source: "google_maps",
        };
        setCached(cacheKey, resolved);
        return resolved;
      }
      if (data?.status === "ZERO_RESULTS") {
        const err = new Error("Could not find this delivery location on Google Maps. Please enter a more specific place or address.");
        err.status = 422;
        throw err;
      }
    } catch (error) {
      if (error.status) throw error;
      console.warn("[Maps] Geocode error, checking fallback:", error.message);
    }
  }

  if (hasCoords) {
    return {
      address: cleanAddress || `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`,
      placeId: cleanPlaceId,
      lat: Number(lat),
      lng: Number(lng),
      source: "fallback_estimate",
    };
  }

  if (cleanAddress) {
    try {
      const osmResults = await fetchNominatimSearch(cleanAddress, 1);
      if (osmResults.length > 0) {
        const first = osmResults[0];
        const resolved = {
          address: cleanAddress,
          formattedAddress: first.description || cleanAddress,
          placeId: first.place_id,
          lat: first.lat,
          lng: first.lng,
          source: "openstreetmap",
        };
        setCached(cacheKey, resolved);
        return resolved;
      }
    } catch (error) {
      console.warn("[Maps] Nominatim geocode error, checking local fallback:", error.message);
    }

    const matched = matchFallbackSite(cleanAddress);
    if (matched) {
      return {
        address: cleanAddress,
        formattedAddress: matched.name,
        placeId: cleanPlaceId,
        lat: matched.lat,
        lng: matched.lng,
        source: "fallback_estimate",
      };
    }
  }

  const err = new Error(
    "Could not find this delivery location. Please pick a suggestion or include a more specific place/city name."
  );
  err.status = 422;
  throw err;
}

/**
 * Pull road driving distance and duration from Google Maps Distance Matrix API.
 */
async function getDrivingDistance(origin, destination) {
  const safeOrigin = {
    name: origin?.name || DEFAULT_ORIGIN.name,
    lat: Number.isFinite(Number(origin?.lat)) ? Number(origin.lat) : DEFAULT_ORIGIN.lat,
    lng: Number.isFinite(Number(origin?.lng)) ? Number(origin.lng) : DEFAULT_ORIGIN.lng,
  };

  const cacheKey = `dm:${safeOrigin.lat.toFixed(5)},${safeOrigin.lng.toFixed(5)}->${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const apiKey = getApiKey();
  if (apiKey) {
    try {
      const data = await fetchGoogleJson("/distancematrix/json", {
        origins: `${safeOrigin.lat},${safeOrigin.lng}`,
        destinations: `${destination.lat},${destination.lng}`,
        mode: "driving",
        units: "metric",
      });

      const element = data?.rows?.[0]?.elements?.[0];
      if (data?.status === "OK" && element?.status === "OK" && element.distance?.value !== undefined) {
        const distanceKm = Math.max(1, Math.round((element.distance.value / 1000) * 10) / 10);
        const result = {
          distanceKm,
          distanceText: element.distance.text || `${distanceKm} km`,
          durationSeconds: element.duration?.value ?? null,
          durationText: element.duration?.text || "",
          source: "google_maps",
          warning: null,
        };
        setCached(cacheKey, result);
        return result;
      }

      const warning = element?.status === "ZERO_RESULTS"
        ? "No drivable road route returned by Google Maps; trying OpenStreetMap routing."
        : `Google Distance Matrix returned ${element?.status || data?.status || "unknown"}; trying OpenStreetMap routing.`;
      console.warn("[Maps]", warning);
    } catch (error) {
      console.warn("[Maps] Distance Matrix error, trying OpenStreetMap routing:", error.message);
    }
  }

  // Free OpenStreetMap OSRM driving route fallback (no API key required)
  try {
    const osrmUrl = `${OSRM_API_BASE}/route/v1/driving/${safeOrigin.lng},${safeOrigin.lat};${destination.lng},${destination.lat}?overview=false`;
    const osrmData = await fetchJsonWithTimeout(osrmUrl, { "User-Agent": OSM_USER_AGENT });
    const route = osrmData?.routes?.[0];
    if (osrmData?.code === "Ok" && route && Number.isFinite(Number(route.distance))) {
      const distanceKm = Math.max(1, Math.round((Number(route.distance) / 1000) * 10) / 10);
      const durationSeconds = Number.isFinite(Number(route.duration)) ? Math.round(Number(route.duration)) : null;
      const result = {
        distanceKm,
        distanceText: `${distanceKm} km`,
        durationSeconds,
        durationText: durationSeconds ? formatDurationText(durationSeconds) : "",
        source: "osrm_osm",
        warning: null,
      };
      setCached(cacheKey, result);
      return result;
    }
  } catch (error) {
    console.warn("[Maps] OSRM routing error, using highway estimate:", error.message);
  }

  return formatFallbackDistance(
    safeOrigin,
    destination,
    "Live road routing services were unreachable; using estimated highway distance."
  );
}

/**
 * Resolve equipment origin coordinates from a database equipment row.
 */
function resolveEquipmentOrigin(equipment) {
  if (
    equipment &&
    equipment.latitude !== null &&
    equipment.latitude !== undefined &&
    equipment.longitude !== null &&
    equipment.longitude !== undefined
  ) {
    const lat = Number(equipment.latitude);
    const lng = Number(equipment.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        name: equipment.location || DEFAULT_ORIGIN.name,
        lat,
        lng,
      };
    }
  }

  if (equipment?.location) {
    const matched = matchFallbackSite(equipment.location);
    if (matched) {
      return {
        name: equipment.location,
        lat: matched.lat,
        lng: matched.lng,
      };
    }
  }

  return DEFAULT_ORIGIN;
}

module.exports = {
  DEFAULT_ORIGIN,
  autocompletePlaces,
  resolveDeliveryPlace,
  getDrivingDistance,
  resolveEquipmentOrigin,
};
