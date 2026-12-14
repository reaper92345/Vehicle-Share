"use client";

import { useEffect, useState, useMemo, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { jwtDecode } from "jwt-decode";
import {
  Truck,
  MapPin,
  Calendar,
  AlertTriangle,
  FileText,
  Search,
  Fuel,
  ShieldCheck,
  Clock,
  Receipt,
  Plus,
  Trash2,
  Copy,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { SmoothModal, MagneticButton, useNotification } from "../../../components/smoothui";
import { EquipmentTrackingMap, DeliveryQuoteResult } from "../../../components/EquipmentTrackingMap";
import { AvailabilityCalendar } from "../../../components/AvailabilityCalendar";
import {
  clearBookingCart,
  getBookingCart,
  removeFromBookingCart,
} from "../../../lib/bookingCart";

interface BookedRange {
  start_date: string;
  end_date: string;
}

interface Equipment {
  id: number | string;
  title: string;
  category: string;
  sub_category?: string;
  description?: string;
  price_per_day: string | number;
  location: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  image_url?: string;
  is_available: boolean;
  quantity?: number;
  owner_name?: string;
  owner_email?: string;
  owner_phone?: string;
  booked_dates?: BookedRange[];
}

interface VehicleBookingItem {
  itemKey: string;
  cartKey?: string;
  equipment: Equipment;
  startDate: string;
  endDate: string;
  deliveryQuote: DeliveryQuoteResult | null;
  showCalendar: boolean;
}

function makeKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `vb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function computeRentalDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 0;
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return 0;
  }
  return Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;
}

function computeDynamicRentalSubtotal(pricePerDay: number | string, rentalDays: number): number {
  if (rentalDays <= 0) return 0;
  const baseDaily = Number(pricePerDay) || 0;
  const durationFactor = rentalDays >= 30 ? 0.8 : rentalDays >= 7 ? 0.9 : 1.0;
  const currentMonth = new Date().getMonth() + 1;
  const seasonFactor = currentMonth >= 6 && currentMonth <= 9 ? 0.92 : 1.05;
  const effectiveDailyRate = Math.round(baseDaily * durationFactor * seasonFactor);
  return effectiveDailyRate * rentalDays;
}

function CreateBookingContent() {
  const router = useRouter();
  const { success, warning: notifyWarning } = useNotification();
  const searchParams = useSearchParams();
  const equipmentId = searchParams.get("equipment_id");
  const modeParam = searchParams.get("mode");

  const [items, setItems] = useState<VehicleBookingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<{ full_name?: string; name?: string; email?: string; user_type?: string; role?: string } | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [showTerms, setShowTerms] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  // Add-vehicle modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [catalogList, setCatalogList] = useState<Equipment[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [addingEquipmentId, setAddingEquipmentId] = useState<string | null>(null);
  const [queuedCartCount, setQueuedCartCount] = useState(0);

  const today = useMemo(() => new Date().toISOString().split("T")[0], []);
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

  // Check authentication & load user info
  useEffect(() => {
    const storedToken = localStorage.getItem("equipshare_token");
    if (storedToken) {
      try {
        const decoded: any = jwtDecode(storedToken);
        if (decoded && decoded.exp && decoded.exp * 1000 < Date.now()) {
          localStorage.removeItem("equipshare_token");
          localStorage.removeItem("equipshare_user");
          setToken(null);
          setUser(null);
          setError("Your login session has expired. Please log in again to book.");
          return;
        }
      } catch (_) {
        localStorage.removeItem("equipshare_token");
        localStorage.removeItem("equipshare_user");
        setToken(null);
        setUser(null);
        return;
      }
    }
    setToken(storedToken);

    const storedUser = localStorage.getItem("equipshare_user");
    if (storedUser) {
      try {
        setUser(JSON.parse(storedUser));
      } catch (_) {}
    }
  }, []);

  const fetchEquipmentDetail = async (id: string | number): Promise<Equipment | null> => {
    const storedToken = localStorage.getItem("equipshare_token");
    const headers: Record<string, string> = {};
    if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    const res = await fetch(`${apiUrl}/api/equipment/${id}`, { headers });
    if (!res.ok) return null;
    const data = await res.json();
    return data.equipment || data;
  };

  // Initial load from ?equipment_id= or booking cart
  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      setLoading(true);
      setError(null);
      const cart = getBookingCart();
      setQueuedCartCount(cart.length);

      try {
        if (equipmentId && modeParam !== "cart") {
          const eq = await fetchEquipmentDetail(equipmentId);
          if (cancelled) return;
          if (!eq) {
            setError("Unable to find the specified equipment listing.");
            setItems([]);
          } else {
            if (!eq.is_available) {
              setError("This equipment is currently marked as unavailable for rent.");
            }
            setItems([
              {
                itemKey: makeKey(),
                equipment: eq,
                startDate: "",
                endDate: "",
                deliveryQuote: null,
                showCalendar: true,
              },
            ]);
          }
          return;
        }

        // Load from cart
        if (cart.length > 0) {
          const loaded: VehicleBookingItem[] = [];
          for (let idx = 0; idx < cart.length; idx++) {
            const c = cart[idx];
            const eq = await fetchEquipmentDetail(c.equipmentId);
            if (eq) {
              loaded.push({
                itemKey: makeKey(),
                cartKey: c.cartKey,
                equipment: eq,
                startDate: "",
                endDate: "",
                deliveryQuote: null,
                showCalendar: idx === 0,
              });
            }
          }
          if (!cancelled) {
            setItems(loaded);
            if (loaded.length === 0) {
              setError("None of the queued vehicles could be loaded.");
            }
          }
          return;
        }

        if (!cancelled) {
          setItems([]);
          setError("No equipment selected. Choose a vehicle from the catalog or add one below.");
        }
      } catch {
        if (!cancelled) {
          setError("Network error while loading equipment details.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadInitial();
    return () => {
      cancelled = true;
    };
  }, [equipmentId, modeParam]);

  const loadCartIntoSession = async () => {
    const cart = getBookingCart();
    if (cart.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const next: VehicleBookingItem[] = [];
      for (let i = 0; i < cart.length; i++) {
        const c = cart[i];
        const eq = await fetchEquipmentDetail(c.equipmentId);
        if (eq) {
          next.push({
            itemKey: makeKey(),
            cartKey: c.cartKey,
            equipment: eq,
            startDate: "",
            endDate: "",
            deliveryQuote: null,
            showCalendar: i === 0,
          });
        }
      }
      if (next.length > 0) setItems(next);
    } finally {
      setLoading(false);
    }
  };

  const openAddVehicleModal = async () => {
    setShowAddModal(true);
    if (catalogList.length > 0) return;
    setLoadingCatalog(true);
    try {
      const res = await fetch(`${apiUrl}/api/equipment?limit=60`);
      if (res.ok) {
        const data = await res.json();
        setCatalogList(Array.isArray(data.equipment) ? data.equipment : []);
      }
    } finally {
      setLoadingCatalog(false);
    }
  };

  const handleAddVehicleToSession = async (eqId: string | number) => {
    setAddingEquipmentId(String(eqId));
    try {
      const eq = await fetchEquipmentDetail(eqId);
      if (!eq) {
        notifyWarning("Not Found", "Could not load details for this vehicle.");
        return;
      }
      if (!eq.is_available) {
        notifyWarning("Unavailable", `${eq.title} is currently unavailable.`);
        return;
      }

      const maxUnits = Math.max(1, Number(eq.quantity) || 1);
      const alreadyInSession = items.filter((it) => String(it.equipment.id) === String(eq.id)).length;
      if (alreadyInSession >= maxUnits) {
        notifyWarning(
          "Unit Limit Reached",
          `This listing has ${maxUnits} unit(s) available and all are already in this booking session.`
        );
        return;
      }

      const defaultDates = items[0] ? { start: items[0].startDate, end: items[0].endDate } : { start: "", end: "" };
      setItems((prev) => [
        ...prev,
        {
          itemKey: makeKey(),
          equipment: eq,
          startDate: defaultDates.start,
          endDate: defaultDates.end,
          deliveryQuote: null,
          showCalendar: false,
        },
      ]);
      setShowAddModal(false);
      setError(null);
    } finally {
      setAddingEquipmentId(null);
    }
  };

  const handleDuplicateItem = (source: VehicleBookingItem) => {
    const maxUnits = Math.max(1, Number(source.equipment.quantity) || 1);
    const alreadyInSession = items.filter((it) => String(it.equipment.id) === String(source.equipment.id)).length;
    if (alreadyInSession >= maxUnits) {
      notifyWarning(
        "Unit Limit Reached",
        `This listing has ${maxUnits} unit(s) available and all are already in this booking session.`
      );
      return;
    }
    setItems((prev) => {
      const index = prev.findIndex((it) => it.itemKey === source.itemKey);
      const clone: VehicleBookingItem = {
        itemKey: makeKey(),
        equipment: source.equipment,
        startDate: source.startDate,
        endDate: source.endDate,
        deliveryQuote: null,
        showCalendar: false,
      };
      const next = [...prev];
      next.splice(index + 1, 0, clone);
      return next;
    });
  };

  const handleRemoveItem = (itemKey: string, cartKey?: string) => {
    setItems((prev) => prev.filter((it) => it.itemKey !== itemKey));
    if (cartKey) {
      removeFromBookingCart(cartKey);
      setQueuedCartCount(getBookingCart().length);
    }
  };

  const updateItem = (itemKey: string, patch: Partial<VehicleBookingItem>) => {
    setItems((prev) => prev.map((it) => (it.itemKey === itemKey ? { ...it, ...patch } : it)));
  };

  const applyFirstDatesToAll = () => {
    if (items.length < 2) return;
    const first = items[0];
    if (!first.startDate || !first.endDate) {
      notifyWarning("Select Dates First", "Pick Start and End dates on the first vehicle before applying to all.");
      return;
    }
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        startDate: first.startDate,
        endDate: first.endDate,
      }))
    );
    success("Dates Applied", `Set ${first.startDate} to ${first.endDate} across all ${items.length} vehicles.`);
  };

  // Compute conflict + pricing per item
  const itemMetrics = useMemo(() => {
    return items.map((it) => {
      const days = computeRentalDays(it.startDate, it.endDate);
      const rentalSubtotal = computeDynamicRentalSubtotal(it.equipment.price_per_day, days);
      const transportFee = it.deliveryQuote?.transportCharge ?? 0;
      const itemTotal = rentalSubtotal + transportFee;
      const maxUnits = Math.max(1, Number(it.equipment.quantity) || 1);

      let conflictMessage: string | null = null;
      if (days > 0) {
        const dbOverlaps = (it.equipment.booked_dates || []).filter((b) => {
          const bStart = b.start_date.slice(0, 10);
          const bEnd = b.end_date.slice(0, 10);
          return it.startDate <= bEnd && it.endDate >= bStart;
        }).length;

        const siblingOverlaps = items.filter(
          (other) =>
            other.itemKey !== it.itemKey &&
            String(other.equipment.id) === String(it.equipment.id) &&
            computeRentalDays(other.startDate, other.endDate) > 0 &&
            it.startDate <= other.endDate &&
            it.endDate >= other.startDate
        ).length;

        if (dbOverlaps + siblingOverlaps >= maxUnits) {
          conflictMessage =
            siblingOverlaps > 0
              ? `Only ${maxUnits} unit(s) of ${it.equipment.title} are available for these overlapping dates (${dbOverlaps} booked, ${siblingOverlaps + 1} in this session). Adjust dates or remove duplicate unit.`
              : `All ${maxUnits} unit(s) of this equipment are already reserved for the selected dates.`;
        }
      }

      return {
        itemKey: it.itemKey,
        days,
        rentalSubtotal,
        transportFee,
        itemTotal,
        conflictMessage,
      };
    });
  }, [items]);

  const grandTotal = useMemo(
    () => itemMetrics.reduce((sum, m) => sum + m.itemTotal, 0),
    [itemMetrics]
  );

  const allItemsReady = useMemo(() => {
    if (items.length === 0) return false;
    return items.every((it, idx) => {
      const m = itemMetrics[idx];
      return it.equipment.is_available && m.days > 0 && !m.conflictMessage && Boolean(it.deliveryQuote);
    });
  }, [items, itemMetrics]);

  const userRole = (user?.user_type || user?.role || "").toLowerCase();
  const isOwnerOnly = userRole === "owner";

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalogList;
    return catalogList.filter(
      (eq) =>
        eq.title.toLowerCase().includes(q) ||
        eq.category.toLowerCase().includes(q) ||
        eq.location.toLowerCase().includes(q)
    );
  }, [catalogList, catalogSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const currentToken = localStorage.getItem("equipshare_token");
    if (!currentToken) {
      setToken(null);
      setError("Please log in to submit your rental booking request.");
      return;
    }

    try {
      const decoded: any = jwtDecode(currentToken);
      if (decoded && decoded.exp && decoded.exp * 1000 < Date.now()) {
        localStorage.removeItem("equipshare_token");
        localStorage.removeItem("equipshare_user");
        setToken(null);
        setUser(null);
        setError("Your session has expired. Please log in again to complete your booking.");
        return;
      }
    } catch (_) {}

    if (isOwnerOnly) {
      setError("Your account is registered as an Owner only. Only Renters can request bookings.");
      return;
    }

    if (items.length === 0) {
      setError("Please add at least one vehicle to book.");
      return;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const m = itemMetrics[i];
      if (!it.equipment.is_available) {
        setError(`${it.equipment.title} is currently unavailable.`);
        return;
      }
      if (!it.startDate || !it.endDate || m.days <= 0) {
        setError(`Please select valid start and end dates for ${it.equipment.title} (#${i + 1}).`);
        return;
      }
      if (m.conflictMessage) {
        setError(m.conflictMessage);
        return;
      }
      if (!it.deliveryQuote) {
        setError(`Please enter a delivery place and calculate distance for ${it.equipment.title} (#${i + 1}).`);
        return;
      }
    }

    if (!termsAccepted) {
      setShowTerms(true);
      return;
    }

    setSubmitting(true);
    try {
      const payloadItems = items.map((it) => ({
        equipment_id: Number(it.equipment.id),
        start_date: it.startDate,
        end_date: it.endDate,
        deployment_location: it.deliveryQuote!.formattedAddress || it.deliveryQuote!.address,
        delivery_place_id: it.deliveryQuote!.placeId || undefined,
        delivery_lat: it.deliveryQuote!.lat,
        delivery_lng: it.deliveryQuote!.lng,
      }));

      const endpoint = payloadItems.length === 1 ? `${apiUrl}/api/bookings` : `${apiUrl}/api/bookings/batch`;
      const body =
        payloadItems.length === 1
          ? { ...payloadItems[0], terms_accepted: true }
          : { terms_accepted: true, items: payloadItems };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${currentToken}`,
        },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        clearBookingCart();
        setQueuedCartCount(0);
        success(
          payloadItems.length > 1 ? `${payloadItems.length} Vehicle Bookings Submitted!` : "Booking Request Submitted!",
          payloadItems.length > 1
            ? "All vehicle requests have been sent to their owners for approval."
            : `Your reservation for ${items[0].equipment.title} is pending owner approval.`,
          {
            label: "View Bookings",
            onClick: () => router.push("/bookings"),
          }
        );
        router.push("/bookings");
      } else {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 401) {
          localStorage.removeItem("equipshare_token");
          localStorage.removeItem("equipshare_user");
          setToken(null);
          setUser(null);
          setError("Your session has expired or is invalid. Please log in again.");
        } else {
          setError(errData.error || "Failed to submit booking request. Please verify dates and delivery locations.");
        }
      }
    } catch {
      setError("Network error while submitting booking request.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 pb-20">
      {/* Navigation Header */}
      <header className="mx-auto max-w-7xl px-6 py-6">
        <nav className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
          <Link href="/" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-700 text-lg font-bold text-white">E</div>
            <div>
              <p className="text-lg font-semibold text-slate-900">EquipShare</p>
              <p className="text-xs text-slate-500">Rent heavy equipment smarter</p>
            </div>
          </Link>
          <div className="flex items-center gap-4">
            <Link href="/equipment" className="text-sm font-semibold text-slate-700 hover:text-slate-900">
              Browse Equipment
            </Link>
            <Link href="/bookings" className="text-sm font-semibold text-slate-700 hover:text-slate-900">
              My Bookings
            </Link>
          </div>
        </nav>
      </header>

      {/* Main Content Container */}
      <div className="mx-auto max-w-6xl px-6 py-4">
        <nav className="mb-6 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <div className="flex items-center gap-2">
            <Link href="/equipment" className="hover:underline">Catalog</Link>
            <span>/</span>
            <span className="text-slate-800 font-medium">
              Book Equipment ({items.length} Vehicle{items.length !== 1 ? "s" : ""})
            </span>
          </div>
          {queuedCartCount > 0 && modeParam !== "cart" && equipmentId && (
            <button
              type="button"
              onClick={loadCartIntoSession}
              className="rounded-xl border border-brand-200 bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 hover:bg-brand-100 transition"
            >
              Load {queuedCartCount} queued vehicle{queuedCartCount > 1 ? "s" : ""} from cart
            </button>
          )}
        </nav>

        {/* Global Error Banner */}
        {error && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-start justify-between">
            <div>
              <p className="font-semibold">Notice</p>
              <p className="mt-0.5">{error}</p>
            </div>
            <button onClick={() => setError(null)} className="text-red-500 hover:text-red-800 text-xs font-bold ml-4">
              ✕
            </button>
          </div>
        )}

        {/* Authentication Banner */}
        {!token && (
          <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <p className="font-semibold text-base">You must be logged in to confirm a booking</p>
                <p className="text-sm text-amber-700 mt-1">
                  Please log in with your renter account to submit this booking request.
                </p>
              </div>
              <Link
                href={`/login?redirect=/bookings/create${equipmentId ? `?equipment_id=${equipmentId}` : modeParam ? `?mode=${modeParam}` : ""}`}
                className="inline-flex items-center justify-center rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 transition whitespace-nowrap"
              >
                Log In to Book
              </Link>
            </div>
          </div>
        )}

        {/* Loading Skeleton */}
        {loading && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 animate-pulse">
            <div className="lg:col-span-8 card p-6 space-y-4">
              <div className="bg-gray-200 h-56 w-full rounded-xl" />
              <div className="bg-gray-200 h-6 w-3/4 rounded" />
              <div className="bg-gray-200 h-20 w-full rounded" />
            </div>
            <div className="lg:col-span-4 card p-6 space-y-4">
              <div className="bg-gray-200 h-6 w-1/2 rounded" />
              <div className="bg-gray-200 h-24 w-full rounded" />
            </div>
          </div>
        )}

        {/* Empty State */}
        {!loading && items.length === 0 && (
          <div className="card p-12 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500 mb-4">
              <Truck className="w-7 h-7" />
            </div>
            <h2 className="text-xl font-bold text-slate-800">No Vehicles Selected</h2>
            <p className="text-slate-600 mt-2 max-w-md mx-auto">
              Add one or more vehicles from the catalog or pick them directly here, and set each vehicle&apos;s delivery address.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button type="button" onClick={openAddVehicleModal} className="btn-primary inline-flex items-center gap-1.5">
                <Plus className="w-4 h-4" />
                <span>Add Vehicle</span>
              </button>
              <Link href="/equipment" className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Browse Catalog
              </Link>
            </div>
          </div>
        )}

        {/* Two-Column Multi-Vehicle Layout */}
        {!loading && items.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Column: Vehicle Cards */}
            <div className="lg:col-span-8 space-y-6">
              {/* Session Toolbar */}
              <div className="card p-4 flex flex-wrap items-center justify-between gap-3 bg-white">
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    {items.length > 1
                      ? `Multi-Vehicle Booking (${items.length} Vehicles)`
                      : "Vehicle Booking Details"}
                  </h1>
                  <p className="text-xs text-slate-500">
                    Each vehicle can have its own rental dates and separate delivery address.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={applyFirstDatesToAll}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Apply dates to all</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openAddVehicleModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-900 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Another Vehicle</span>
                  </button>
                </div>
              </div>

              {/* Per-Vehicle Cards */}
              {items.map((item, idx) => {
                const metric = itemMetrics[idx];
                const eq = item.equipment;
                const maxUnits = Math.max(1, Number(eq.quantity) || 1);
                const sameCount = items.filter((o) => String(o.equipment.id) === String(eq.id)).length;

                return (
                  <div key={item.itemKey} className="card overflow-visible p-5 sm:p-6 space-y-5">
                    {/* Vehicle Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                      <div className="flex items-start gap-4">
                        <div className="h-20 w-24 rounded-xl bg-slate-100 overflow-hidden shrink-0 border border-slate-200">
                          {eq.image_url ? (
                            <img src={eq.image_url} alt={eq.title} className="h-full w-full object-cover" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-slate-400">
                              <Truck className="w-7 h-7" />
                            </div>
                          )}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-slate-900 text-white px-2 py-0.5 text-[11px] font-bold">
                              Vehicle #{idx + 1}
                            </span>
                            <span className="rounded-full bg-brand-50 text-brand-700 px-2.5 py-0.5 text-xs font-semibold">
                              {eq.category}
                            </span>
                            {maxUnits > 1 && (
                              <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-[11px] font-medium">
                                {maxUnits} units total
                              </span>
                            )}
                          </div>
                          <h2 className="text-lg font-bold text-slate-900 mt-1">{eq.title}</h2>
                          <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{eq.location}</span>
                            {eq.owner_name && <span> · Owner: {eq.owner_name}</span>}
                          </p>
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2">
                        <div className="text-right">
                          <p className="text-lg font-black text-brand-700">रु{Number(eq.price_per_day).toLocaleString()}</p>
                          <p className="text-[11px] text-slate-400">/ day</p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {sameCount < maxUnits && (
                            <button
                              type="button"
                              onClick={() => handleDuplicateItem(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-100 transition"
                              title="Add another unit of this vehicle, copying its dates"
                            >
                              <Copy className="w-3 h-3" />
                              <span>Duplicate</span>
                            </button>
                          )}
                          {(items.length > 1 || item.cartKey) && (
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.itemKey, item.cartKey)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 transition"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Dates Selection */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>Rental Dates for Vehicle #{idx + 1}</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => updateItem(item.itemKey, { showCalendar: !item.showCalendar })}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
                        >
                          <span>{item.showCalendar ? "Hide Calendar" : "Show Availability Calendar"}</span>
                          {item.showCalendar ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      </div>

                      {item.showCalendar && (
                        <AvailabilityCalendar
                          bookedRanges={eq.booked_dates || []}
                          quantity={maxUnits}
                          startDate={item.startDate}
                          endDate={item.endDate}
                          onSelectDate={(start, end) =>
                            updateItem(item.itemKey, { startDate: start, endDate: end })
                          }
                        />
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">Start Date</label>
                          <input
                            type="date"
                            min={today}
                            value={item.startDate}
                            onChange={(e) => {
                              const nextStart = e.target.value;
                              updateItem(item.itemKey, {
                                startDate: nextStart,
                                endDate: item.endDate && nextStart > item.endDate ? nextStart : item.endDate,
                              });
                            }}
                            className="input text-xs"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">End Date</label>
                          <input
                            type="date"
                            min={item.startDate || today}
                            value={item.endDate}
                            onChange={(e) => updateItem(item.itemKey, { endDate: e.target.value })}
                            className="input text-xs"
                            required
                          />
                        </div>
                      </div>

                      {metric.conflictMessage && (
                        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                          <AlertTriangle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                          <span>{metric.conflictMessage}</span>
                        </div>
                      )}
                    </div>

                    {/* Independent Delivery Location & Distance Calculator */}
                    <EquipmentTrackingMap
                      equipmentId={eq.id}
                      equipmentTitle={eq.title}
                      equipmentCategory={eq.category}
                      mode="booking"
                      origin={{
                        name: eq.location,
                        lat: eq.latitude !== undefined && eq.latitude !== null ? Number(eq.latitude) : null,
                        lng: eq.longitude !== undefined && eq.longitude !== null ? Number(eq.longitude) : null,
                      }}
                      onDestinationChange={(_site, _distKm, _fee, quote) => {
                        if (quote) {
                          updateItem(item.itemKey, { deliveryQuote: quote });
                        }
                      }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Right Column: Combined Order Summary & Checkout */}
            <div className="lg:col-span-4 card p-6 lg:sticky lg:top-6">
              <h2 className="text-xl font-bold text-slate-900 mb-1">Booking Summary</h2>
              <p className="text-xs text-slate-500 mb-5">
                Review each vehicle&apos;s dates, delivery location, and combined estimate.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-3 max-h-[45vh] overflow-y-auto pr-1">
                  {items.map((item, idx) => {
                    const m = itemMetrics[idx];
                    return (
                      <div key={item.itemKey} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-bold text-slate-900">
                            #{idx + 1} {item.equipment.title}
                          </p>
                          <span className="font-black text-brand-700 whitespace-nowrap">
                            रु{m.itemTotal.toLocaleString()}
                          </span>
                        </div>

                        <div className="flex justify-between text-slate-600">
                          <span>Dates:</span>
                          <span className="font-medium text-slate-800">
                            {m.days > 0 ? `${item.startDate} → ${item.endDate} (${m.days}d)` : "Not selected"}
                          </span>
                        </div>

                        <div className="flex justify-between gap-2 text-slate-600">
                          <span className="shrink-0">Delivery:</span>
                          <span className={`text-right truncate ${item.deliveryQuote ? "font-medium text-slate-800" : "text-amber-700 font-semibold"}`}>
                            {item.deliveryQuote
                              ? `${item.deliveryQuote.formattedAddress || item.deliveryQuote.address} (${item.deliveryQuote.distanceKm} km)`
                              : "Pending place"}
                          </span>
                        </div>

                        <div className="flex justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                          <span>Rental: रु{m.rentalSubtotal.toLocaleString()}</span>
                          <span>Transport: {item.deliveryQuote ? `रु${m.transportFee.toLocaleString()}` : "—"}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Grand Total */}
                <div className="rounded-xl border border-brand-200 bg-brand-50/70 p-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Grand Total ({items.length} Vehicle{items.length > 1 ? "s" : ""})
                    </p>
                    <p className="text-[11px] text-slate-500">Includes dynamic rate & transport</p>
                  </div>
                  <p className="text-xl font-black text-brand-700">रु{grandTotal.toLocaleString()}</p>
                </div>

                {/* Terms Agreement */}
                <div className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
                  <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-700 focus:ring-brand-500 cursor-pointer"
                      checked={termsAccepted}
                      onChange={(e) => setTermsAccepted(e.target.checked)}
                    />
                    <span className="leading-relaxed">
                      I confirm that I have reviewed and agree to the{" "}
                      <button
                        type="button"
                        className="font-bold text-brand-700 underline hover:text-brand-900 inline"
                        onClick={() => setShowTerms(true)}
                      >
                        EquipShare Rental Agreement & Terms
                      </button>
                      .
                    </span>
                  </label>
                  {!termsAccepted && (
                    <button
                      type="button"
                      onClick={() => setShowTerms(true)}
                      className="mt-2.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-brand-700 hover:text-brand-900 bg-brand-50 px-2.5 py-1 rounded-lg border border-brand-100"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Review Terms & Conditions</span>
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting || !allItemsReady}
                  className={`btn-primary w-full flex items-center justify-center gap-2 ${
                    submitting || !allItemsReady ? "opacity-50 cursor-not-allowed" : ""
                  }`}
                >
                  {submitting ? (
                    <>
                      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      <span>Submitting {items.length > 1 ? `${items.length} Bookings...` : "Request..."}</span>
                    </>
                  ) : !allItemsReady ? (
                    "Complete Dates & Delivery Places"
                  ) : !termsAccepted ? (
                    "Review Terms & Submit"
                  ) : items.length > 1 ? (
                    `Request ${items.length} Bookings • रु${grandTotal.toLocaleString()}`
                  ) : (
                    `Request Booking • रु${grandTotal.toLocaleString()}`
                  )}
                </button>

                <div className="text-center pt-1">
                  <Link href="/equipment" className="text-xs text-slate-500 hover:text-slate-800 hover:underline">
                    ← Back to Equipment Catalog
                  </Link>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Add Another Vehicle Modal */}
      <SmoothModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        title="Add Vehicle to Booking Session"
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Search by vehicle name, category, or city..."
              className="input pl-9 text-sm"
            />
          </div>

          <div className="max-h-[55vh] overflow-y-auto space-y-2.5 pr-1">
            {loadingCatalog ? (
              <p className="text-center text-xs text-slate-500 py-8">Loading available machinery...</p>
            ) : filteredCatalog.length === 0 ? (
              <p className="text-center text-xs text-slate-500 py-8">No matching equipment found.</p>
            ) : (
              filteredCatalog.map((eq) => {
                const maxUnits = Math.max(1, Number(eq.quantity) || 1);
                const countInSession = items.filter((it) => String(it.equipment.id) === String(eq.id)).length;
                const atLimit = countInSession >= maxUnits || !eq.is_available;

                return (
                  <div
                    key={eq.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 hover:bg-slate-50 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-12 w-14 rounded-lg bg-slate-100 overflow-hidden shrink-0">
                        {eq.image_url ? (
                          <img src={eq.image_url} alt={eq.title} className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-slate-400">
                            <Truck className="w-5 h-5" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">{eq.title}</p>
                        <p className="text-xs text-slate-500 truncate">
                          {eq.category} · {eq.location} · रु{Number(eq.price_per_day).toLocaleString()}/day
                        </p>
                        {countInSession > 0 && (
                          <p className="text-[11px] font-semibold text-brand-700">
                            {countInSession} of {maxUnits} unit(s) added
                          </p>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={atLimit || addingEquipmentId === String(eq.id)}
                      onClick={() => handleAddVehicleToSession(eq.id)}
                      className="rounded-xl bg-brand-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-900 transition disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {addingEquipmentId === String(eq.id)
                        ? "Adding..."
                        : !eq.is_available
                        ? "Unavailable"
                        : countInSession >= maxUnits
                        ? "Max Added"
                        : "Add"}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </SmoothModal>

      {/* Terms & Conditions Modal */}
      <SmoothModal
        isOpen={showTerms}
        onClose={() => setShowTerms(false)}
        title="EquipShare Rental Agreement & Terms"
        className="max-w-2xl"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-500">
            Please carefully review the following policies and liabilities prior to requesting machinery rental.
          </p>

          <div className="max-h-[55vh] overflow-y-auto pr-2 space-y-3.5 text-xs text-slate-700 leading-relaxed border-y border-slate-100 py-3">
            <div className="rounded-xl bg-slate-50 p-3 border border-slate-200/80">
              <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5 text-xs">
                <Search className="w-3.5 h-3.5 text-slate-700" />
                <span>1. Machinery Condition on Handover & Inspection</span>
              </h4>
              <p>
                The hire customer is obligated to thoroughly inspect the machine at the designated project site/depot upon delivery. Pre-existing wear, fluid leaks, structural damage, or missing attachments must be recorded in writing with photographs prior to operation.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 border border-slate-200/80">
              <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5 text-xs">
                <Fuel className="w-3.5 h-3.5 text-slate-700" />
                <span>2. Fuel Policy & Certified Operator Liability</span>
              </h4>
              <p>
                Equipment is delivered with a documented fuel level and must be returned with an equivalent level; refueling surcharges apply otherwise. Only certified, licensed heavy-machinery operators may handle the equipment.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 border border-slate-200/80">
              <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5 text-xs">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-700" />
                <span>3. Security Deposit & Return Delay Penalties</span>
              </h4>
              <p>
                Equipment owners reserve the right to request a refundable damage deposit. Delays past the agreed end date without approved extensions will incur a daily penalty rate of the base daily fee plus 20%.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 border border-slate-200/80">
              <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5 text-xs">
                <Clock className="w-3.5 h-3.5 text-slate-700" />
                <span>4. Cancellation & Refund Policy</span>
              </h4>
              <p>
                Cancellations requested prior to owner approval are 100% free with no penalty. Cancellations made more than 48 hours prior to start date receive a 50% refund. Cancellations made inside 48 hours or after mobilization are non-refundable.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 p-3 border border-slate-200/80">
              <h4 className="font-bold text-slate-900 mb-1 flex items-center gap-1.5 text-xs">
                <Receipt className="w-3.5 h-3.5 text-slate-700" />
                <span>5. Payment Confirmation & Electronic Invoice Receipt</span>
              </h4>
              <p>
                Rental transactions are processed in Nepalese Rupees (NPR रु) via secure QR payment settlement. Upon payment confirmation, an official invoice receipt is delivered to your registered email.
              </p>
            </div>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 text-xs text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-emerald-400 text-brand-700 focus:ring-brand-500 cursor-pointer"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
            />
            <span className="font-medium leading-relaxed">
              I have read, understood, and accept the EquipShare Rental Agreement & Terms in full.
            </span>
          </label>

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 transition"
              onClick={() => setShowTerms(false)}
            >
              Close
            </button>
            <MagneticButton
              disabled={!termsAccepted}
              onClick={() => setShowTerms(false)}
              className="btn-primary text-xs py-2 px-5 rounded-xl"
            >
              Confirm Agreement & Continue
            </MagneticButton>
          </div>
        </div>
      </SmoothModal>
    </main>
  );
}

export default function CreateBookingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50 p-12 text-center text-slate-500">Loading booking page...</div>}>
      <CreateBookingContent />
    </Suspense>
  );
}
