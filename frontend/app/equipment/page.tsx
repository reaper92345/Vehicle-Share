"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { Truck, Pencil, MapPin, Navigation, Crosshair, Plus, ShoppingBag, X, Star, ChevronLeft, ChevronRight } from "lucide-react";
import PortalNav from "../../components/PortalNav";
import { useNotification } from "../../components/smoothui";
import {
  BookingCartItem,
  CART_CHANGED_EVENT,
  addToBookingCart,
  clearBookingCart,
  getBookingCart,
} from "../../lib/bookingCart";

interface Equipment {
  id: string;
  owner_id?: string;
  title: string;
  category: string;
  sub_category: string;
  description: string;
  price_per_day: string;
  location: string;
  latitude?: number;
  longitude?: number;
  distance_km?: number | string;
  image_url: string;
  is_available: boolean;
  quantity?: number;
  owner_name?: string;
  owner_email?: string;
  owner_phone?: string;
  average_rating?: number | null;
  review_count?: number;
}

export default function EquipmentListPage() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [location, setLocation] = useState("");
  const [page, setPage] = useState(1);
  const limit = 18;
  const [activeTab, setActiveTab] = useState<"equipment" | "renter">("equipment");
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [radiusKm, setRadiusKm] = useState<string>("50");
  const [geoLocating, setGeoLocating] = useState(false);
  const [sortByDistance, setSortByDistance] = useState(false);
  const [user, setUser] = useState<{ id?: string; name?: string; email?: string; image?: string; role?: string; user_type?: string } | null>(null);
  const [bookingCart, setBookingCart] = useState<BookingCartItem[]>([]);
  const { success: notifySuccess, warning: notifyWarning } = useNotification();
  const router = useRouter();

  // Load logged‑in user info & sync booking cart
  useEffect(() => {
    const stored = localStorage.getItem("equipshare_user");
    if (stored) {
      try {
        setUser(JSON.parse(stored));
      } catch (_) { }
    }
    const syncCart = () => setBookingCart(getBookingCart());
    syncCart();
    window.addEventListener(CART_CHANGED_EVENT, syncCart);
    window.addEventListener("storage", syncCart);
    return () => {
      window.removeEventListener(CART_CHANGED_EVENT, syncCart);
      window.removeEventListener("storage", syncCart);
    };
  }, []);

  const handleQueueEquipment = (item: Equipment) => {
    const result = addToBookingCart({
      equipmentId: String(item.id),
      title: item.title,
      category: item.category,
      pricePerDay: Number(item.price_per_day) || 0,
      location: item.location,
      imageUrl: item.image_url,
      quantity: item.quantity || 1,
    });
    if (result.added) {
      setBookingCart(result.items);
      notifySuccess("Added to Multi-Booking", `${item.title} queued (${result.items.length} vehicle${result.items.length > 1 ? "s" : ""} selected).`);
    } else if (result.reason) {
      notifyWarning("Unit Limit Reached", result.reason);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem("equipshare_token");
    localStorage.removeItem("equipshare_user");
    setUser(null);
    router.push("/");
  };

  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      alert("Geolocation is not supported by your browser.");
      return;
    }
    setGeoLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setSortByDistance(true);
        setGeoLocating(false);
      },
      () => {
        // Fallback to Kathmandu Valley coordinates if browser permission is denied or simulated
        setUserCoords({ lat: 27.7172, lng: 85.3240 });
        setSortByDistance(true);
        setGeoLocating(false);
      },
      { timeout: 7000 }
    );
  };

  const handleClearLocation = () => {
    setUserCoords(null);
    setSortByDistance(false);
  };

  // State for toggling role display on avatar click
  const [showRole, setShowRole] = useState(false);

  // Helper to get user initial
  const getInitial = () => {
    if (!user) return "U";
    if (user.name?.trim().length) return user.name.trim()[0].toUpperCase();
    if (user.email?.trim().length) return user.email.trim()[0].toUpperCase();
    return "U";
  };

  const fetcher = (url: string) =>
    fetch(url).then((res) => {
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    });

  const queryParams = new URLSearchParams();
  queryParams.append("page", String(page));
  queryParams.append("limit", String(limit));
  if (category) queryParams.append("category", category);
  if (location) queryParams.append("location", location);
  if (search) queryParams.append("search", search);
  if (userCoords && sortByDistance) {
    queryParams.append("lat", String(userCoords.lat));
    queryParams.append("lng", String(userCoords.lng));
    if (radiusKm && radiusKm !== "all") {
      queryParams.append("radius_km", radiusKm);
    }
    queryParams.append("sort", "distance");
  }

  const apiUrl = `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"}/api/equipment?${queryParams.toString()}`;
  const { data: equipmentResp, error, isLoading, mutate } = useSWR<{
    equipment: Equipment[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }>(apiUrl, fetcher, { revalidateOnFocus: false });

  const equipmentList = equipmentResp?.equipment || [];
  const totalCount = equipmentResp?.total ?? equipmentList.length;
  const totalPages = equipmentResp?.totalPages ?? 1;

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [category, location, search, userCoords, radiusKm, sortByDistance]);

  // Re-fetch when filters or page change
  useEffect(() => {
    mutate();
  }, [category, location, search, userCoords, radiusKm, sortByDistance, page]);

  // Render tab navigation – show Renter tab only for renter/admin roles
  // Show Renter tab unconditionally; RenterDashboard component will handle auth/role checks
  const canSeeRenterTab = ["admin", "owner", "both"].includes(user?.role?.toLowerCase() ?? "");

  return (
    <main className="min-h-screen bg-slate-50 pb-20">
      <PortalNav subtitle="Nepal heavy equipment marketplace" />

      {/* Main Catalog Content */}
      <div className="mx-auto max-w-7xl px-6 py-4">
        {/* Filters */}
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div>
              <h1 className="text-3xl font-bold text-slate-900">Browse Equipment</h1>
              <p className="mt-1 text-slate-600">Find agricultural and construction gear available for rent.</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input type="text" placeholder="Search keyword..." className="input max-w-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
              <input type="text" placeholder="City/Location..." className="input max-w-xs" value={location} onChange={(e) => setLocation(e.target.value)} />
              <select className="input max-w-xs" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">All Categories</option>
                <option value="Agriculture">Agriculture</option>
                <option value="Construction">Construction</option>
              </select>
              <button type="button" className="btn-primary" onClick={() => mutate()} title="Refresh listings based on filters">Filter</button>
            </div>
          </div>

          {/* Geospatial Proximity & Radius Bounding-Box Controls */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleDetectLocation}
                disabled={geoLocating}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all shadow-xs ${userCoords
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200"
                  }`}
                title="Sort listings by physical distance from your current location"
              >
                <Navigation className={`w-3.5 h-3.5 ${geoLocating ? "animate-spin text-brand-600" : ""}`} />
                <span>
                  {geoLocating ? "Detecting GPS..." : userCoords ? "Location Active (Near You)" : "Sort By Distance"}
                </span>
              </button>

              {userCoords && (
                <>
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span>Radius:</span>
                    <select
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-1 focus:ring-brand-500"
                      value={radiusKm}
                      onChange={(e) => setRadiusKm(e.target.value)}
                    >
                      <option value="25">Within 25 km</option>
                      <option value="50">Within 50 km</option>
                      <option value="100">Within 100 km</option>
                      <option value="200">Within 200 km</option>
                      <option value="all">Entire Country (All Nepal)</option>
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearLocation}
                    className="text-xs text-slate-400 hover:text-slate-600 underline"
                  >
                    Reset
                  </button>
                </>
              )}
            </div>

            <div className="text-xs text-slate-500 font-medium flex items-center gap-1">
              <Crosshair className="w-3.5 h-3.5 text-slate-400" />
              <span>Haversine Great-Circle Proximity Engine</span>
            </div>
          </div>

          {/* Loading skeleton */}
          {isLoading && (
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="card flex flex-col overflow-hidden animate-pulse">
                  <div className="bg-gray-200 h-48 w-full" />
                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center justify-between mb-2">
                      <span className="bg-gray-200 h-4 w-1/3 rounded" />
                      <span className="bg-gray-200 h-4 w-1/4 rounded" />
                    </div>
                    <div className="bg-gray-200 h-5 w-2/3 rounded mb-2" />
                    <div className="bg-gray-200 h-3 w-full rounded mb-4" />
                    <div className="flex justify-between items-center mt-auto pt-4 border-t border-slate-100">
                      <div>
                        <div className="bg-gray-200 h-3 w-1/2 rounded" />
                        <div className="bg-gray-200 h-4 w-1/3 rounded mt-1" />
                      </div>
                      <div className="bg-gray-200 h-8 w-20 rounded" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Equipment list */}
          {!isLoading && equipmentList && (
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {equipmentList.map((item) => (
                <div key={item.id} className="card flex flex-col overflow-hidden border border-slate-200/80 shadow-xs hover:shadow-md transition-shadow duration-200 bg-white rounded-2xl">
                  <Link href={`/equipment/${item.id}`} className="block overflow-hidden">
                    <img src={item.image_url} alt={item.title} className="h-48 w-full object-cover border-b border-slate-100 hover:scale-[1.02] transition-transform duration-200" />
                  </Link>
                  <div className="flex flex-1 flex-col p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{item.category}</span>
                        {item.review_count && item.review_count > 0 ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 border border-amber-100">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                            {item.average_rating} ({item.review_count})
                          </span>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        {item.distance_km !== null && item.distance_km !== undefined && (
                          <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-700 border border-emerald-100 flex items-center gap-0.5">
                            <Navigation className="w-3 h-3 inline" />
                            {item.distance_km} km
                          </span>
                        )}
                        <span>{item.location}</span>
                      </div>
                    </div>
                    <Link href={`/equipment/${item.id}`} className="mt-3 text-lg font-bold text-slate-900 hover:text-brand-700 transition-colors">
                      {item.title}
                    </Link>
                    {item.owner_name && (
                      <p className="mt-1 text-xs text-slate-500">
                        Owner: {item.owner_name}
                        {item.owner_phone ? ` · ${item.owner_phone}` : ""}
                      </p>
                    )}
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">{item.description}</p>
                    <div className="mt-auto pt-4">
                      <div className="flex items-center justify-between border-t border-slate-100 pt-4">
                        <div>
                          <p className="text-xs text-slate-500">Price per day</p>
                          <p className="text-xl font-bold text-slate-900">रु{item.price_per_day}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {item.quantity !== undefined ? item.quantity : 1} unit{(item.quantity || 1) > 1 ? "s" : ""} available
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {user && (user.id === item.owner_id || ["admin"].includes(user.role?.toLowerCase() || "")) && (
                            <Link href={`/equipment/edit/${item.id}`}>
                              <button
                                className="flex items-center gap-1 text-xs py-2 px-3 rounded-xl border border-brand-200 bg-brand-50 hover:bg-brand-100 text-brand-700 font-medium transition-colors"
                                title="Edit this equipment listing and units"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => handleQueueEquipment(item)}
                            className="flex items-center gap-1 text-xs py-2 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold transition-colors"
                            title="Add to multi-vehicle booking list"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>
                              Add to Booking
                              {(() => {
                                const queued = bookingCart.filter((c) => String(c.equipmentId) === String(item.id)).length;
                                return queued > 0 ? ` (${queued})` : "";
                              })()}
                            </span>
                          </button>
                          <Link href={`/bookings/create?equipment_id=${item.id}`}>
                            <button className="btn-primary text-xs py-2 px-4 rounded-xl font-semibold shadow-xs hover:bg-brand-800 transition-colors" title="Book this equipment">
                              Book Now
                            </button>
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pagination Bar */}
          {!isLoading && totalPages > 1 && (
            <div className="mt-10 flex flex-col sm:flex-row items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-xs">
              <p className="text-xs font-medium text-slate-600 tabular-nums">
                Showing <span className="font-bold text-slate-900">{(page - 1) * limit + 1}</span>–
                <span className="font-bold text-slate-900">{Math.min(page * limit, totalCount)}</span> of{" "}
                <span className="font-bold text-slate-900">{totalCount}</span> machines
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <span className="px-3 text-xs font-bold text-slate-700 tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => {
                    setPage((p) => Math.min(totalPages, p + 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
      </div>

      {/* Floating Multi-Vehicle Booking Cart Bar */}
      {bookingCart.length > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 w-[92%] max-w-2xl rounded-2xl border border-slate-800 bg-slate-900/95 text-white px-5 py-3.5 shadow-2xl backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-bold">
                {bookingCart.length} Vehicle{bookingCart.length > 1 ? "s" : ""} Ready to Book
              </p>
              <p className="text-xs text-slate-300 truncate max-w-xs sm:max-w-sm">
                {bookingCart.map((c) => c.title).join(", ")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              onClick={() => {
                clearBookingCart();
                setBookingCart([]);
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 transition"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
            <Link
              href="/bookings/create?mode=cart"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-bold text-slate-950 transition whitespace-nowrap"
            >
              <span>Proceed to Multi-Booking ({bookingCart.length}) →</span>
            </Link>
          </div>
        </div>
      )}
    </main>
  );
}