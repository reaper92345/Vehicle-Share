"use client";

import React, { useState, useMemo, useEffect, useRef } from "react";
import { Truck, MapPin, Navigation, Search, Loader2, AlertCircle, CheckCircle2, Clock, ExternalLink } from "lucide-react";
import { cn } from "../lib/utils";

export interface LocationPoint {
  name: string;
  district: string;
  lat: number;
  lng: number;
  isDepot?: boolean;
}

export interface DeliveryQuoteResult {
  address: string;
  formattedAddress?: string;
  placeId?: string | null;
  lat: number;
  lng: number;
  distanceKm: number;
  distanceText?: string;
  durationText?: string;
  transportCharge: number;
  mobilization?: {
    baseFee: number;
    perKmRate: number;
    distanceFee: number;
    totalMobilization: number;
    vehicleType: string;
  };
  source: "google_maps" | "osrm_osm" | "openstreetmap" | "fallback_estimate";
  warning?: string | null;
}

interface AutocompletePrediction {
  place_id: string;
  description: string;
  main_text: string;
  secondary_text: string;
  lat?: number;
  lng?: number;
}

// Major central hubs & construction project hotspots across Nepal (used as fallback/tracking presets)
export const NEPAL_DEPOT_AND_SITES: LocationPoint[] = [
  { name: "EquipShare Central Heavy Depot (Jagati)", district: "Bhaktapur", lat: 27.6698, lng: 85.4385, isDepot: true },
  { name: "Kathmandu Ring Road Project Site", district: "Kathmandu", lat: 27.7172, lng: 85.3240 },
  { name: "Nagdhunga Tunnel Bypass Project", district: "Dhading / Kathmandu", lat: 27.7089, lng: 85.1950 },
  { name: "Pokhara Ring Road & Highway Expansion", district: "Kaski", lat: 28.2096, lng: 83.9856 },
  { name: "Narayanghat-Mugling Road Widening", district: "Chitwan", lat: 27.6934, lng: 84.4300 },
  { name: "Hetauda Industrial Corridor", district: "Makwanpur", lat: 27.4287, lng: 85.0328 },
  { name: "Bhairahawa Airport Cargo Link", district: "Rupandehi", lat: 27.5045, lng: 83.4500 },
  { name: "Biratnagar SEZ Commercial Hub", district: "Morang", lat: 26.4525, lng: 87.2718 },
  { name: "Birendranagar Highway Depot", district: "Surkhet", lat: 28.6019, lng: 81.6338 },
];

export const DEPOT_ORIGIN: LocationPoint = NEPAL_DEPOT_AND_SITES[0]; // Jagati-7, Bhaktapur

// Calculate Haversine distance in kilometers with standard Nepal highway tortuosity factor (~1.38x for hilly terrain)
export function calculateNepalRoadDistanceKm(origin: LocationPoint, destination: LocationPoint): number {
  const R = 6371;
  const dLat = ((destination.lat - origin.lat) * Math.PI) / 180;
  const dLng = ((destination.lng - origin.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((origin.lat * Math.PI) / 180) *
      Math.cos((destination.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const straightLineKm = R * c;

  if (straightLineKm < 1) return 5;
  return Math.round(straightLineKm * 1.38);
}

// Calculate Heavy Machinery mobilization fees
export function calculateMobilizationCharge(
  distanceKm: number,
  category: string = "Construction"
): {
  baseFee: number;
  perKmRate: number;
  distanceFee: number;
  totalMobilization: number;
  vehicleType: string;
} {
  const safeDistance = Math.max(0, Number(distanceKm) || 0);
  const isHeavyConstruction =
    category.toLowerCase().includes("construction") ||
    category.toLowerCase().includes("excavator") ||
    category.toLowerCase().includes("grader");

  if (isHeavyConstruction) {
    const baseFee = 5000;
    const perKmRate = 250;
    const distanceFee = Math.round(safeDistance * perKmRate);
    return {
      baseFee,
      perKmRate,
      distanceFee,
      totalMobilization: baseFee + distanceFee,
      vehicleType: "Multi-Axle Low-Bed Heavy Carrier",
    };
  } else {
    const baseFee = 2000;
    const perKmRate = 120;
    const distanceFee = Math.round(safeDistance * perKmRate);
    return {
      baseFee,
      perKmRate,
      distanceFee,
      totalMobilization: baseFee + distanceFee,
      vehicleType: "Standard Heavy Flatbed Truck",
    };
  }
}

interface EquipmentTrackingMapProps {
  equipmentId?: number | string;
  equipmentTitle: string;
  equipmentCategory?: string;
  mode?: "booking" | "tracking";
  origin?: { name: string; lat?: number | null; lng?: number | null };
  selectedDestinationName?: string;
  onDestinationChange?: (
    destination: LocationPoint,
    distanceKm: number,
    transportCharge: number,
    quote?: DeliveryQuoteResult
  ) => void;
  inputRef?: React.RefObject<HTMLInputElement>;
  className?: string;
}

export function EquipmentTrackingMap({
  equipmentId,
  equipmentTitle,
  equipmentCategory = "Construction",
  mode = "tracking",
  origin,
  selectedDestinationName,
  onDestinationChange,
  inputRef,
  className,
}: EquipmentTrackingMapProps) {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

  // Resolve origin coordinates (from equipment listing or default depot)
  const originPoint = useMemo<LocationPoint>(() => {
    const lat = origin?.lat !== undefined && origin?.lat !== null ? Number(origin.lat) : NaN;
    const lng = origin?.lng !== undefined && origin?.lng !== null ? Number(origin.lng) : NaN;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return {
        name: origin?.name || DEPOT_ORIGIN.name,
        district: origin?.name || DEPOT_ORIGIN.district,
        lat,
        lng,
        isDepot: true,
      };
    }
    return {
      ...DEPOT_ORIGIN,
      name: origin?.name || DEPOT_ORIGIN.name,
    };
  }, [origin]);

  // Tracking mode state (backwards compatible for Hire Dashboard)
  const [selectedSite, setSelectedSite] = useState<LocationPoint>(() => {
    if (selectedDestinationName) {
      const match = NEPAL_DEPOT_AND_SITES.find(
        (s) =>
          s.name.toLowerCase().includes(selectedDestinationName.toLowerCase()) ||
          s.district.toLowerCase().includes(selectedDestinationName.toLowerCase())
      );
      if (match) return match;
    }
    return NEPAL_DEPOT_AND_SITES[1];
  });
  const [transitProgress] = useState<number>(35);

  // Booking mode state: user-entered delivery place + Google Maps quote
  const [searchQuery, setSearchQuery] = useState<string>(selectedDestinationName || "");
  const [predictions, setPredictions] = useState<AutocompletePrediction[]>([]);
  const [showDropdown, setShowDropdown] = useState<boolean>(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState<boolean>(false);
  const [calculatingQuote, setCalculatingQuote] = useState<boolean>(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [resolvedQuote, setResolvedQuote] = useState<DeliveryQuoteResult | null>(null);

  const dropdownContainerRef = useRef<HTMLDivElement>(null);
  const skipNextAutocompleteRef = useRef<boolean>(false);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownContainerRef.current && !dropdownContainerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Debounced Places Autocomplete lookup in booking mode
  useEffect(() => {
    if (mode !== "booking") return;
    if (skipNextAutocompleteRef.current) {
      skipNextAutocompleteRef.current = false;
      return;
    }

    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setPredictions([]);
      setShowDropdown(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const res = await fetch(
          `${apiUrl}/api/maps/autocomplete?input=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = await res.json();
          const list: AutocompletePrediction[] = Array.isArray(data.predictions) ? data.predictions : [];
          setPredictions(list);
          setShowDropdown(list.length > 0);
        }
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setPredictions([]);
        }
      } finally {
        setLoadingSuggestions(false);
      }
    }, 280);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, mode, apiUrl]);

  const requestDeliveryQuote = async (payload: {
    address: string;
    place_id?: string;
    lat?: number;
    lng?: number;
  }) => {
    if (!equipmentId) {
      setQuoteError("Equipment reference is missing.");
      return;
    }
    const cleanAddress = payload.address.trim();
    if (!cleanAddress) {
      setQuoteError("Please enter a delivery location or address.");
      return;
    }

    setCalculatingQuote(true);
    setQuoteError(null);
    setShowDropdown(false);

    try {
      const res = await fetch(`${apiUrl}/api/maps/delivery-quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          equipment_id: Number(equipmentId),
          address: cleanAddress,
          place_id: payload.place_id,
          lat: payload.lat,
          lng: payload.lng,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setQuoteError(data.error || "Could not calculate OpenStreetMap distance for this place.");
        return;
      }

      const mobilization = data.mobilization || calculateMobilizationCharge(data.distance_km, equipmentCategory);
      const quote: DeliveryQuoteResult = {
        address: data.destination?.address || cleanAddress,
        formattedAddress: data.destination?.formattedAddress || data.destination?.address || cleanAddress,
        placeId: data.destination?.placeId || null,
        lat: Number(data.destination?.lat),
        lng: Number(data.destination?.lng),
        distanceKm: Number(data.distance_km),
        distanceText: data.distance_text,
        durationText: data.duration_text,
        transportCharge: Number(mobilization.totalMobilization),
        mobilization,
        source:
          data.source === "google_maps" || data.source === "osrm_osm" || data.source === "openstreetmap"
            ? data.source
            : "fallback_estimate",
        warning: data.warning || null,
      };

      skipNextAutocompleteRef.current = true;
      setSearchQuery(quote.formattedAddress || quote.address);
      setResolvedQuote(quote);

      if (onDestinationChange) {
        onDestinationChange(
          {
            name: quote.formattedAddress || quote.address,
            district: quote.formattedAddress || quote.address,
            lat: quote.lat,
            lng: quote.lng,
          },
          quote.distanceKm,
          quote.transportCharge,
          quote
        );
      }
    } catch (_) {
      setQuoteError("Network error while fetching distance from OpenStreetMap.");
    } finally {
      setCalculatingQuote(false);
    }
  };

  const handleSelectPrediction = (prediction: AutocompletePrediction) => {
    skipNextAutocompleteRef.current = true;
    setSearchQuery(prediction.description);
    setShowDropdown(false);
    requestDeliveryQuote({
      address: prediction.description,
      place_id: prediction.place_id,
      lat: prediction.lat,
      lng: prediction.lng,
    });
  };

  const handleTrackingSelect = (site: LocationPoint) => {
    setSelectedSite(site);
    const dist = calculateNepalRoadDistanceKm(originPoint, site);
    const cost = calculateMobilizationCharge(dist, equipmentCategory).totalMobilization;
    if (onDestinationChange) {
      onDestinationChange(site, dist, cost);
    }
  };

  const distanceKm = useMemo(() => {
    if (mode === "booking") {
      return resolvedQuote ? resolvedQuote.distanceKm : 0;
    }
    return calculateNepalRoadDistanceKm(originPoint, selectedSite);
  }, [mode, resolvedQuote, originPoint, selectedSite]);

  const charges = useMemo(() => {
    if (mode === "booking" && resolvedQuote?.mobilization) {
      return resolvedQuote.mobilization;
    }
    return calculateMobilizationCharge(distanceKm, equipmentCategory);
  }, [mode, resolvedQuote, distanceKm, equipmentCategory]);

  // OpenStreetMap embed URL & directions link (keyless, zero-cost)
  const { osmEmbedUrl, osmDirectionsUrl } = useMemo(() => {
    const buildEmbed = (
      p1: { lat: number; lng: number },
      p2?: { lat: number; lng: number } | null
    ) => {
      const markerLat = p2 ? p2.lat : p1.lat;
      const markerLng = p2 ? p2.lng : p1.lng;
      const minLatRaw = p2 ? Math.min(p1.lat, p2.lat) : p1.lat;
      const maxLatRaw = p2 ? Math.max(p1.lat, p2.lat) : p1.lat;
      const minLngRaw = p2 ? Math.min(p1.lng, p2.lng) : p1.lng;
      const maxLngRaw = p2 ? Math.max(p1.lng, p2.lng) : p1.lng;

      const padLat = Math.max(0.025, (maxLatRaw - minLatRaw) * 0.25);
      const padLng = Math.max(0.035, (maxLngRaw - minLngRaw) * 0.25);

      const bbox = [
        (minLngRaw - padLng).toFixed(5),
        (minLatRaw - padLat).toFixed(5),
        (maxLngRaw + padLng).toFixed(5),
        (maxLatRaw + padLat).toFixed(5),
      ].join(",");

      const embed = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${markerLat},${markerLng}`;
      const directions = p2
        ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${p1.lat}%2C${p1.lng}%3B${p2.lat}%2C${p2.lng}`
        : `https://www.openstreetmap.org/?mlat=${markerLat}&mlon=${markerLng}#map=13/${markerLat}/${markerLng}`;

      return { osmEmbedUrl: embed, osmDirectionsUrl: directions };
    };

    if (mode === "booking") {
      return buildEmbed(originPoint, resolvedQuote);
    }
    return buildEmbed(originPoint, selectedSite);
  }, [mode, resolvedQuote, originPoint, selectedSite]);

  return (
    <div className={cn("rounded-2xl border border-slate-200 bg-white p-5 shadow-sm overflow-visible", className)}>
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-500 animate-ping" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">
              {mode === "booking" ? "OpenStreetMap Delivery Routing" : "Live Fleet GPS Telematics (OSM)"}
            </span>
          </div>
          <h3 className="text-base font-bold text-slate-900 mt-0.5">
            {mode === "booking"
              ? "Vehicle Delivery Place & Distance Calculator"
              : "Heavy Machine Transit & Route Tracking"}
          </h3>
          <p className="text-xs text-slate-500">
            Dispatched from <strong className="text-slate-800">{originPoint.name}</strong> to your delivery site.
          </p>
        </div>

        {/* Dispatch Status Pill */}
        <div className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs text-white shrink-0">
          <Truck className="w-4 h-4 text-emerald-400" />
          <div>
            <span className="block text-[10px] text-slate-400 uppercase font-medium">Mobilization Carrier</span>
            <span className="font-bold text-emerald-400">{charges.vehicleType}</span>
          </div>
        </div>
      </div>

      {/* Booking Mode: User-entered Delivery Location Input */}
      {mode === "booking" && (
        <div ref={dropdownContainerRef} className="mt-4 relative">
          <label className="block text-xs font-bold text-slate-800 mb-1.5">
            Where should we deliver this vehicle? <span className="text-red-500">*</span>
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <MapPin className="w-4 h-4 text-brand-700 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setQuoteError(null);
                }}
                onFocus={() => {
                  if (predictions.length > 0) setShowDropdown(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (showDropdown && predictions.length > 0) {
                      handleSelectPrediction(predictions[0]);
                    } else {
                      requestDeliveryQuote({ address: searchQuery });
                    }
                  }
                }}
                placeholder="Type any delivery place, project site, or address (e.g., Pokhara Lakeside, Lalitpur...)"
                className="input pl-9 pr-9 text-xs font-medium w-full"
              />
              {loadingSuggestions && (
                <Loader2 className="w-4 h-4 text-slate-400 animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
              )}
            </div>
            <button
              type="button"
              disabled={calculatingQuote || !searchQuery.trim()}
              onClick={() => requestDeliveryQuote({ address: searchQuery })}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-brand-900 transition disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {calculatingQuote ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Calculating...</span>
                </>
              ) : (
                <>
                  <Search className="w-3.5 h-3.5" />
                  <span>Get Distance</span>
                </>
              )}
            </button>
          </div>

          {/* Autocomplete Predictions Dropdown */}
          {showDropdown && predictions.length > 0 && (
            <ul className="absolute z-30 mt-1.5 w-full rounded-xl border border-slate-200 bg-white shadow-xl max-h-60 overflow-y-auto divide-y divide-slate-100">
              {predictions.map((p) => (
                <li key={p.place_id}>
                  <button
                    type="button"
                    onClick={() => handleSelectPrediction(p)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-brand-50 transition flex items-start gap-2.5"
                  >
                    <MapPin className="w-4 h-4 text-brand-600 mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{p.main_text}</p>
                      {p.secondary_text && (
                        <p className="text-[11px] text-slate-500 truncate">{p.secondary_text}</p>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {quoteError && (
            <div className="mt-2 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{quoteError}</span>
            </div>
          )}

          {resolvedQuote?.warning && (
            <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{resolvedQuote.warning}</span>
            </div>
          )}
        </div>
      )}

      {/* Interactive OpenStreetMap Visual */}
      <div className="mt-4 relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
        <iframe
          title="OpenStreetMap Live Machinery Location"
          src={osmEmbedUrl}
          className="w-full h-64 sm:h-72 border-0"
          loading="lazy"
        />

        {/* Open in OpenStreetMap Link */}
        <a
          href={osmDirectionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-lg bg-white/95 backdrop-blur-md px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 shadow-sm border border-slate-200 hover:bg-white transition"
        >
          <ExternalLink className="w-3 h-3 text-brand-700" />
          <span>Open in OSM</span>
        </a>

        {/* Floating Telematics Overlay */}
        <div className="absolute top-3 left-3 bg-white/95 backdrop-blur-md rounded-xl p-3 shadow-md border border-slate-200 text-xs max-w-xs space-y-1.5">
          <div className="flex items-center justify-between gap-4 font-bold text-slate-800">
            <span>Machine</span>
            <span className="text-brand-700 truncate max-w-[140px]">{equipmentTitle}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-slate-600">
            <span>Origin:</span>
            <span className="font-medium text-slate-900 truncate max-w-[150px]">{originPoint.name}</span>
          </div>
          <div className="flex items-center justify-between gap-4 text-slate-600">
            <span>Delivery Site:</span>
            <span className="font-bold text-brand-700 truncate max-w-[150px]">
              {mode === "booking"
                ? resolvedQuote
                  ? resolvedQuote.formattedAddress || resolvedQuote.address
                  : "Not selected yet"
                : selectedSite.name}
            </span>
          </div>
          <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-3 text-slate-700">
            <span>Road Distance:</span>
            <span className="font-black text-slate-900">
              {mode === "booking" && !resolvedQuote ? "—" : `${distanceKm} KM`}
            </span>
          </div>
          {mode === "booking" && resolvedQuote?.durationText && (
            <div className="flex items-center justify-between gap-3 text-slate-600">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" /> Est. Drive:
              </span>
              <span className="font-semibold text-slate-800">{resolvedQuote.durationText}</span>
            </div>
          )}
        </div>

        {/* Floating Status / Source Badge */}
        {mode === "booking" ? (
          <div className="absolute bottom-3 right-3 bg-slate-900/90 text-white backdrop-blur-md rounded-xl px-3.5 py-2 shadow-lg text-xs flex items-center gap-2">
            {resolvedQuote ? (
              <>
                <CheckCircle2
                  className={cn(
                    "w-4 h-4",
                    resolvedQuote.source === "fallback_estimate" ? "text-amber-400" : "text-emerald-400"
                  )}
                />
                <div className="flex flex-col">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Distance Source</span>
                  <span
                    className={cn(
                      "font-bold",
                      resolvedQuote.source === "fallback_estimate" ? "text-amber-300" : "text-emerald-400"
                    )}
                  >
                    {resolvedQuote.source === "google_maps"
                      ? "Google Maps API"
                      : resolvedQuote.source === "osrm_osm" || resolvedQuote.source === "openstreetmap"
                      ? "OpenStreetMap Road"
                      : "Estimated Highway"}
                  </span>
                </div>
              </>
            ) : (
              <>
                <Navigation className="w-4 h-4 text-slate-300" />
                <span className="text-slate-200 font-medium">Enter delivery place above</span>
              </>
            )}
          </div>
        ) : (
          <div className="absolute bottom-3 right-3 bg-slate-900/90 text-white backdrop-blur-md rounded-xl px-3.5 py-2 shadow-lg text-xs flex items-center gap-3">
            <div className="flex flex-col">
              <span className="text-[10px] text-slate-400 uppercase font-bold">Transit Status</span>
              <span className="font-bold text-emerald-400">
                {transitProgress < 10
                  ? "At Depot"
                  : transitProgress < 90
                  ? "In Transit (En Route)"
                  : "Arrived at Project Site"}
              </span>
            </div>
            <div className="w-16 bg-slate-700 h-1.5 rounded-full overflow-hidden">
              <div className="bg-emerald-400 h-full rounded-full" style={{ width: `${transitProgress}%` }} />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Bar: Tracking Preset Selector (tracking mode) + Haulage Fee Breakdown */}
      <div className="mt-5 grid gap-4 lg:grid-cols-12 items-center">
        {mode === "tracking" ? (
          <div className="lg:col-span-6 space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              Select Project Destination Site in Nepal:
            </label>
            <select
              value={selectedSite.name}
              onChange={(e) => {
                const site = NEPAL_DEPOT_AND_SITES.find((s) => s.name === e.target.value);
                if (site) handleTrackingSelect(site);
              }}
              className="input bg-slate-50 text-xs font-medium w-full"
            >
              {NEPAL_DEPOT_AND_SITES.map((site) => (
                <option key={site.name} value={site.name}>
                  {site.isDepot ? "[Depot] " : "[Site] "}
                  {site.name} ({site.district})
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500">
              Distance computed via Bagmati & Prithvi Highway road networks.
            </p>
          </div>
        ) : (
          <div className="lg:col-span-6 space-y-1.5">
            <p className="text-xs font-bold text-slate-800">Route Summary</p>
            {resolvedQuote ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                <p className="text-slate-600">
                  <span className="font-semibold text-slate-800">From:</span> {originPoint.name}
                </p>
                <p className="text-slate-600">
                  <span className="font-semibold text-slate-800">To:</span>{" "}
                  {resolvedQuote.formattedAddress || resolvedQuote.address}
                </p>
                <p className="text-slate-500 text-[11px]">
                  Road distance: <strong>{distanceKm} km</strong>
                  {resolvedQuote.durationText ? ` · Est. transit: ${resolvedQuote.durationText}` : ""}
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-500 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
                Search and select your project delivery location above to calculate exact road distance and haulage charges.
              </p>
            )}
          </div>
        )}

        {/* Transportation Fee Breakdown Card */}
        <div className="lg:col-span-6 rounded-xl border border-brand-200 bg-brand-50/60 p-3.5">
          <div className="flex items-center justify-between text-xs pb-1.5 border-b border-brand-100">
            <span className="text-slate-600 font-medium">
              Distance ({mode === "booking" && !resolvedQuote ? "—" : `${distanceKm} km`} × रु {charges.perKmRate}/km):
            </span>
            <span className="font-semibold text-slate-800">
              {mode === "booking" && !resolvedQuote ? "—" : `रु ${charges.distanceFee.toLocaleString()}`}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs py-1.5 border-b border-brand-100">
            <span className="text-slate-600 font-medium">Base Mobilization & Tie-Down:</span>
            <span className="font-semibold text-slate-800">
              {mode === "booking" && !resolvedQuote ? "—" : `रु ${charges.baseFee.toLocaleString()}`}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs pt-2">
            <div>
              <span className="font-black text-slate-900 block text-xs">Total Transportation Charge:</span>
              <span className="text-[10px] text-slate-500">Subject to 13% VAT tax invoice</span>
            </div>
            <span className="text-base font-black text-brand-700">
              {mode === "booking" && !resolvedQuote ? "—" : `रु ${charges.totalMobilization.toLocaleString()}`}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
