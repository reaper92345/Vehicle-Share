"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  Phone,
  Plus,
  ShieldCheck,
  Star,
  Truck,
  User,
} from "lucide-react";
import PortalNav from "../../../components/PortalNav";
import { AvailabilityCalendar } from "../../../components/AvailabilityCalendar";
import { useNotification } from "../../../components/smoothui";
import { addToBookingCart, getBookingCart } from "../../../lib/bookingCart";

interface BookedRange {
  start_date: string;
  end_date: string;
}

interface EquipmentDetail {
  id: number | string;
  owner_id: string;
  title: string;
  category: string;
  sub_category: string;
  description?: string;
  price_per_day: number | string;
  location: string;
  image_url?: string;
  is_available: boolean;
  quantity?: number;
  owner_name?: string;
  owner_email?: string;
  owner_phone?: string;
  booked_dates?: BookedRange[];
}

interface ReviewItem {
  id: number;
  rating: number;
  comment?: string;
  reviewer_name: string;
  created_at: string;
}

interface InspectionItem {
  id: number;
  inspection_type: string;
  engine_hours: number | string;
  fuel_level: string;
  overall_condition: string;
  checklist_passed: boolean;
  notes?: string;
  inspector_name?: string;
  created_at: string;
}

export default function EquipmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { success: notifySuccess, warning: notifyWarning } = useNotification();

  const [equipment, setEquipment] = useState<EquipmentDetail | null>(null);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [avgRating, setAvgRating] = useState<number | null>(null);
  const [inspections, setInspections] = useState<InspectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [queuedCount, setQueuedCount] = useState(0);

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

  useEffect(() => {
    if (!id) return;
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [resEq, resRev, resIns] = await Promise.all([
          fetch(`${apiUrl}/api/equipment/${id}`),
          fetch(`${apiUrl}/api/reviews/equipment/${id}`),
          fetch(`${apiUrl}/api/inspections/equipment/${id}`),
        ]);

        if (!resEq.ok) {
          if (!cancelled) setError("Equipment listing not found.");
          return;
        }

        const eqData = await resEq.json();
        const eq = eqData.equipment || eqData;
        if (!cancelled) {
          setEquipment(eq);
          const cart = getBookingCart();
          setQueuedCount(cart.filter((c) => String(c.equipmentId) === String(eq.id)).length);
        }

        if (resRev.ok) {
          const revData = await resRev.json();
          if (!cancelled) {
            setReviews(revData.reviews || []);
            setAvgRating(revData.average_rating ?? null);
          }
        }

        if (resIns.ok) {
          const insData = await resIns.json();
          if (!cancelled) {
            setInspections(insData.inspections || []);
          }
        }
      } catch {
        if (!cancelled) setError("Network error while loading equipment details.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [apiUrl, id]);

  const handleAddToCart = () => {
    if (!equipment) return;
    const res = addToBookingCart({
      equipmentId: String(equipment.id),
      title: equipment.title,
      category: equipment.category,
      pricePerDay: Number(equipment.price_per_day),
      imageUrl: equipment.image_url,
      location: equipment.location,
      quantity: equipment.quantity,
    });
    if (res.added) {
      setQueuedCount((prev) => prev + 1);
      notifySuccess("Added to Booking List", `${equipment.title} queued for multi-vehicle checkout.`);
    } else {
      notifyWarning("Unit Limit Reached", res.reason || "All available units are already queued.");
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 pb-20">
      <PortalNav subtitle="Verified machinery specifications & availability" />

      <div className="mx-auto max-w-6xl px-6 py-2">
        <Link
          href="/equipment"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900 mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Catalog</span>
        </Link>

        {loading && (
          <div className="card p-10 text-center text-slate-500">Loading equipment profile...</div>
        )}

        {!loading && error && (
          <div className="card p-10 text-center">
            <p className="text-red-600 font-semibold">{error}</p>
            <Link href="/equipment" className="btn-primary mt-4 inline-block text-sm">
              Return to Catalog
            </Link>
          </div>
        )}

        {!loading && equipment && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left Column: Image, Description, Inspections, Reviews */}
            <div className="lg:col-span-7 space-y-6">
              <div className="card overflow-hidden bg-white border border-slate-200 rounded-2xl">
                <div className="relative h-72 sm:h-80 w-full bg-slate-100">
                  {equipment.image_url ? (
                    <img src={equipment.image_url} alt={equipment.title} className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                      <Truck className="w-12 h-12" />
                    </div>
                  )}
                  <div className="absolute top-4 left-4 flex items-center gap-2">
                    <span className="rounded-full bg-brand-700/95 text-white px-3 py-1 text-xs font-semibold shadow-xs">
                      {equipment.category}
                    </span>
                    <span className="rounded-full bg-white/95 text-slate-800 px-3 py-1 text-xs font-medium shadow-xs">
                      {equipment.sub_category}
                    </span>
                  </div>
                </div>

                <div className="p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">{equipment.title}</h1>
                      <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {equipment.location}
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                          <Truck className="w-3.5 h-3.5 text-slate-400" />
                          {equipment.quantity || 1} unit{(equipment.quantity || 1) > 1 ? "s" : ""} available
                        </span>
                        {avgRating !== null && (
                          <span className="inline-flex items-center gap-1 font-bold text-amber-700">
                            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                            {avgRating} ({reviews.length} review{reviews.length === 1 ? "" : "s"})
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-left sm:text-right">
                      <p className="text-xs font-medium text-slate-500">Base Daily Rate</p>
                      <p className="text-2xl font-black text-brand-700 tabular-nums">
                        रु{Number(equipment.price_per_day).toLocaleString()}
                      </p>
                    </div>
                  </div>

                  {equipment.description && (
                    <div className="pt-4 border-t border-slate-100">
                      <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                        Technical Specifications
                      </h2>
                      <p className="text-sm text-slate-700 leading-relaxed">{equipment.description}</p>
                    </div>
                  )}

                  {equipment.owner_name && (
                    <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                      <div className="flex items-center gap-2">
                        <User className="w-4 h-4 text-slate-400" />
                        <span>
                          Listed by <strong className="text-slate-900">{equipment.owner_name}</strong>
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-100">
                          <ShieldCheck className="w-3 h-3" /> Verified Owner
                        </span>
                      </div>
                      {equipment.owner_phone && (
                        <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          {equipment.owner_phone}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Inspection & Maintenance History */}
              <div className="card p-6 bg-white border border-slate-200 rounded-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                    <h2 className="text-base font-bold text-slate-900">Machinery Inspection & Maintenance Logs</h2>
                  </div>
                  <span className="text-xs text-slate-500">{inspections.length} record(s)</span>
                </div>

                {inspections.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">
                    No inspection logs uploaded yet for this unit. Pre-delivery inspection is performed at dispatch.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {inspections.map((ins) => (
                      <div
                        key={ins.id}
                        className="rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 capitalize">
                              {ins.inspection_type.replace(/_/g, " ")}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                ins.checklist_passed
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {ins.overall_condition}
                            </span>
                          </div>
                          <p className="text-slate-600 mt-1 tabular-nums">
                            Engine Hours: <strong>{ins.engine_hours}h</strong> · Fuel: <strong>{ins.fuel_level}</strong>
                            {ins.inspector_name ? ` · Inspector: ${ins.inspector_name}` : ""}
                          </p>
                          {ins.notes && <p className="text-slate-600 mt-1">{ins.notes}</p>}
                        </div>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {String(ins.created_at).slice(0, 10)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Verified Renter Reviews */}
              <div className="card p-6 bg-white border border-slate-200 rounded-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Star className="w-4 h-4 text-amber-500 fill-amber-400" />
                    <h2 className="text-base font-bold text-slate-900">Verified Renter Reviews</h2>
                  </div>
                  {avgRating !== null && (
                    <span className="text-xs font-bold text-slate-700">
                      {avgRating} / 5.0 ({reviews.length})
                    </span>
                  )}
                </div>

                {reviews.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No renter reviews yet for this equipment.</p>
                ) : (
                  <div className="space-y-3">
                    {reviews.map((rev) => (
                      <div key={rev.id} className="rounded-xl border border-slate-100 bg-slate-50/50 p-3.5 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900">{rev.reviewer_name}</span>
                          <span className="inline-flex items-center gap-1 font-bold text-amber-600">
                            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                            {rev.rating}/5
                          </span>
                        </div>
                        {rev.comment && <p className="text-slate-600 leading-relaxed">{rev.comment}</p>}
                        <p className="text-[10px] text-slate-400 tabular-nums">{String(rev.created_at).slice(0, 10)}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Live Availability Calendar & Booking CTA */}
            <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-6">
              <div className="card p-6 bg-white border border-slate-200 rounded-2xl space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-brand-700" />
                    <span>Live Availability Calendar</span>
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      equipment.is_available ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                    }`}
                  >
                    {equipment.is_available ? "Available" : "Unavailable"}
                  </span>
                </div>

                <AvailabilityCalendar
                  bookedRanges={equipment.booked_dates || []}
                  quantity={Number(equipment.quantity) || 1}
                  startDate={startDate}
                  endDate={endDate}
                  onSelectDate={(s, e) => {
                    setStartDate(s);
                    setEndDate(e);
                  }}
                />

                <div className="space-y-2.5 pt-2">
                  <button
                    type="button"
                    disabled={!equipment.is_available}
                    onClick={() => router.push(`/bookings/create?equipment_id=${equipment.id}`)}
                    className="btn-primary w-full py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Reserve This Equipment</span>
                  </button>

                  <button
                    type="button"
                    disabled={!equipment.is_available}
                    onClick={handleAddToCart}
                    className="w-full py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      Add to Multi-Vehicle Booking{queuedCount > 0 ? ` (${queuedCount} queued)` : ""}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
