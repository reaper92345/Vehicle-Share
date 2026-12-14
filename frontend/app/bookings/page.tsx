"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { 
  Truck, 
  ClipboardList, 
  MapPin, 
  Calendar, 
  Phone, 
  Mail, 
  QrCode, 
  Check, 
  X,
  RotateCcw,
  CheckCircle 
} from "lucide-react";
import { AnimatedTabs } from "../../components/smoothui/AnimatedTabs";
import { MagneticButton } from "../../components/smoothui/MagneticButton";
import { TiltCard } from "../../components/smoothui/TiltCard";
import { ReviewModal } from "../../components/ReviewModal";

interface Booking {
  id: string | number;
  equipment_id: string | number;
  equipment_title: string;
  location?: string;
  image_url?: string;
  owner_name?: string;
  renter_name?: string;
  renter_email?: string;
  renter_phone?: string;
  price_per_day?: string | number;
  start_date: string;
  end_date: string;
  total_price: string | number;
  status: "Pending" | "Approved" | "Active" | "Completed" | "Cancelled" | string;
  payment_status: "paid" | "unpaid" | string;
  created_at?: string;
  booking_group_id?: string | null;
  deployment_location?: string | null;
  delivery_distance_km?: string | number | null;
}

interface GroupPaymentTarget {
  groupId: string;
  amount: number;
  count: number;
  bookingIds: Array<string | number>;
}

export default function BookingsPage() {
  const router = useRouter();
  const [renterBookings, setRenterBookings] = useState<Booking[]>([]);
  const [ownerBookings, setOwnerBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<{ role?: string; user_type?: string; name?: string; full_name?: string } | null>(null);
  const [activeTab, setActiveTab] = useState<"owner" | "renter">("owner");

  // Status update state (for owner approving/rejecting)
  const [updatingId, setUpdatingId] = useState<string | number | null>(null);
  const [returningId, setReturningId] = useState<string | number | null>(null);
  const [reviewBooking, setReviewBooking] = useState<{ id: string | number; title: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // QR Payment modal state (for renters paying)
  const [activePaymentBooking, setActivePaymentBooking] = useState<Booking | null>(null);
  const [activeGroupPayment, setActiveGroupPayment] = useState<GroupPaymentTarget | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [paymentUrl, setPaymentUrl] = useState<string | null>(null);
  const [qrIsLocalhost, setQrIsLocalhost] = useState(false);
  const [customLanIp, setCustomLanIp] = useState("");
  const [showIpEditor, setShowIpEditor] = useState(false);
  const [loadingQr, setLoadingQr] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccess, setPaymentSuccess] = useState(false);
  const [receiptInfo, setReceiptInfo] = useState<{ invoiceNo?: string; emailSent?: boolean; previewUrl?: string } | null>(null);

  const userRole = (user?.role || user?.user_type || "").toLowerCase();
  const isOwner = ["owner", "both", "admin"].includes(userRole);
  // Do NOT fall back to renter when role is unknown — wait for /api/auth/me response
  const isRenter = ["renter", "both", "admin"].includes(userRole);

  // Fetch both renter bookings and owner incoming requests
  const fetchAllBookings = async () => {
    const storedToken = localStorage.getItem("equipshare_token");
    setToken(storedToken);

    const storedUser = localStorage.getItem("equipshare_user");
    let parsedUser = null;
    if (storedUser) {
      try {
        parsedUser = JSON.parse(storedUser);
        setUser(parsedUser);
      } catch (_) {}
    }

    if (!storedToken) {
      setLoading(false);
      return;
    }

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    const headers = { Authorization: `Bearer ${storedToken}` };

    try {
      // Always fetch fresh user data from server to get accurate role
      // (localStorage may have stale/missing role from old sessions)
      try {
        const resMe = await fetch(`${apiUrl}/api/auth/me`, { headers });
        if (resMe.ok) {
          const meData = await resMe.json();
          const freshUser = meData.user || meData;
          // Normalise: ensure role field is always present
          freshUser.role = freshUser.role || freshUser.user_type;
          parsedUser = freshUser;
          setUser(freshUser);
          localStorage.setItem("equipshare_user", JSON.stringify(freshUser));
        } else if (resMe.status === 401) {
          localStorage.removeItem("equipshare_token");
          localStorage.removeItem("equipshare_user");
          setToken(null);
          setUser(null);
          setLoading(false);
          return;
        }
      } catch (_) {
        // If /me fails (network), fall back to cached parsedUser
      }

      const roleStr = (parsedUser?.role || parsedUser?.user_type || "").toLowerCase();

      // Fetch Renter bookings (what I rented)
      const resRenter = await fetch(`${apiUrl}/api/bookings/me`, { headers });
      if (resRenter.ok) {
        const data = await resRenter.json();
        setRenterBookings(Array.isArray(data) ? data : data.bookings || []);
      } else if (resRenter.status === 401) {
        localStorage.removeItem("equipshare_token");
        localStorage.removeItem("equipshare_user");
        setToken(null);
        setUser(null);
        setLoading(false);
        return;
      }

      // Fetch Owner bookings (requests for my equipment)
      const resOwner = await fetch(`${apiUrl}/api/bookings/owner/dashboard`, { headers });
      if (resOwner.ok) {
        const dataOwner = await resOwner.json();
        const ownerList = Array.isArray(dataOwner) ? dataOwner : dataOwner.bookings || [];
        setOwnerBookings(ownerList);

        // Smart default tab selection:
        if (roleStr === "owner" || (ownerList.length > 0 && roleStr !== "renter")) {
          setActiveTab("owner");
        } else if (roleStr === "renter") {
          setActiveTab("renter");
        }
      }
    } catch (err) {
      console.error("Error fetching bookings:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAllBookings();
  }, []);

  // Owner action: Approve or Reject a booking request
  const handleUpdateStatus = async (bookingId: string | number, nextStatus: "Approved" | "Cancelled") => {
    setUpdatingId(bookingId);
    setActionError(null);
    setActionSuccess(null);

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    try {
      const res = await fetch(`${apiUrl}/api/bookings/${bookingId}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: nextStatus }),
      });

      if (res.ok) {
        setActionSuccess(`Booking request ${nextStatus.toLowerCase()} successfully.`);
        // Refresh bookings
        await fetchAllBookings();
        setTimeout(() => setActionSuccess(null), 3000);
      } else {
        const err = await res.json().catch(() => ({}));
        setActionError(err.error || `Failed to set status to ${nextStatus}.`);
      }
    } catch (e) {
      setActionError("Network error while updating booking status.");
    } finally {
      setUpdatingId(null);
    }
  };

  // Renter action: QR payment modal
  const buildQrEndpoint = (path: string, overrideIp?: string) => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    const api = new URL(apiUrl);
    const savedIp = (overrideIp !== undefined ? overrideIp : localStorage.getItem("equipshare_lan_ip") || "").trim();
    if (overrideIp === undefined && savedIp) {
      setCustomLanIp(savedIp);
    }
    const browserHost = window.location.hostname;
    const isBrowserLoopback = ["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"].includes(browserHost.toLowerCase());
    const portSuffix = api.port ? `:${api.port}` : "";
    let qrEndpoint = `${apiUrl}${path}`;
    if (savedIp) {
      const scanOrigin = `${window.location.protocol}//${savedIp}${portSuffix}`;
      qrEndpoint += `?origin=${encodeURIComponent(scanOrigin)}`;
    } else if (!isBrowserLoopback) {
      const scanOrigin = `${window.location.protocol}//${browserHost}${portSuffix}`;
      qrEndpoint += `?origin=${encodeURIComponent(scanOrigin)}`;
    }
    return qrEndpoint;
  };

  const handleOpenPayment = async (booking: Booking, overrideIp?: string) => {
    setActiveGroupPayment(null);
    setActivePaymentBooking(booking);
    setQrDataUrl(null);
    setPaymentUrl(null);
    setQrIsLocalhost(false);
    setPaymentError(null);
    setPaymentSuccess(false);
    setReceiptInfo(null);
    setLoadingQr(true);

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    try {
      const qrEndpoint = buildQrEndpoint(`/api/payments/${booking.id}/qr`, overrideIp);

      const res = await fetch(qrEndpoint, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setQrDataUrl(data.qrDataUrl);
        setPaymentUrl(data.paymentUrl || null);
        const isLocal = Boolean(data.isLocalhost);
        setQrIsLocalhost(isLocal);
        if (isLocal) setShowIpEditor(true);
      } else {
        const err = await res.json().catch(() => ({}));
        setPaymentError(err.error || "Failed to generate QR payment code.");
      }
    } catch (e) {
      setPaymentError("Network error while generating QR code.");
    } finally {
      setLoadingQr(false);
    }
  };

  useEffect(() => {
    if (!activePaymentBooking || !token || paymentSuccess || !qrDataUrl) return;
    let stopped = false;
    let proceedTimer = 0;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    const bookingId = activePaymentBooking.id;

    const check = async () => {
      try {
        const res = await fetch(`${apiUrl}/api/payments/${bookingId}/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || stopped) return;
        const data = await res.json();
        if (data.payment_status !== "paid" || stopped) return;

        stopped = true;
        setPaymentSuccess(true);
        setReceiptInfo({ invoiceNo: data.invoiceNo });
        setActionSuccess(`Payment successful. Receipt #${data.invoiceNo || "INV"} is ready.`);
        setRenterBookings((prev) =>
          prev.map((b) =>
            String(b.id) === String(bookingId)
              ? {
                  ...b,
                  payment_status: "paid",
                  status: b.status === "Approved" ? "Active" : b.status,
                }
              : b
          )
        );
        proceedTimer = window.setTimeout(() => {
          setActivePaymentBooking(null);
          router.push("/hire/dashboard");
        }, 1800);
      } catch {
        // Keep polling until the scan is received.
      }
    };

    const timer = window.setInterval(check, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(proceedTimer);
    };
  }, [activePaymentBooking, token, paymentSuccess, qrDataUrl, router]);

  const handleOpenGroupPayment = async (groupId: string, overrideIp?: string) => {
    setActivePaymentBooking(null);
    setActiveGroupPayment({ groupId, amount: 0, count: 0, bookingIds: [] });
    setQrDataUrl(null);
    setPaymentUrl(null);
    setQrIsLocalhost(false);
    setPaymentError(null);
    setPaymentSuccess(false);
    setReceiptInfo(null);
    setLoadingQr(true);

    try {
      const qrEndpoint = buildQrEndpoint(`/api/payments/group/${groupId}/qr`, overrideIp);
      const res = await fetch(qrEndpoint, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setQrDataUrl(data.qrDataUrl);
        setPaymentUrl(data.paymentUrl || null);
        const isLocal = Boolean(data.isLocalhost);
        setQrIsLocalhost(isLocal);
        if (isLocal) setShowIpEditor(true);
        setActiveGroupPayment({
          groupId,
          amount: Number(data.amount) || 0,
          count: Number(data.payableCount) || 0,
          bookingIds: Array.isArray(data.bookingIds) ? data.bookingIds : [],
        });
      } else {
        const err = await res.json().catch(() => ({}));
        setPaymentError(err.error || "Failed to generate group QR payment code.");
      }
    } catch {
      setPaymentError("Network error while generating group QR code.");
    } finally {
      setLoadingQr(false);
    }
  };

  useEffect(() => {
    if (!activeGroupPayment || !token || paymentSuccess || !qrDataUrl) return;
    if (activeGroupPayment.bookingIds.length === 0) return;
    let stopped = false;
    let proceedTimer = 0;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    const groupId = activeGroupPayment.groupId;
    const expectedIds = activeGroupPayment.bookingIds.map(String);

    const check = async () => {
      try {
        const res = await fetch(`${apiUrl}/api/payments/group/${groupId}/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || stopped) return;
        const data = await res.json();
        const bookings = Array.isArray(data.bookings) ? data.bookings : [];
        const paidIds = new Set(
          bookings.filter((b: { id: string | number; payment_status: string }) => b.payment_status === "paid").map((b: { id: string | number }) => String(b.id))
        );
        if (!expectedIds.every((id) => paidIds.has(id)) || stopped) return;

        stopped = true;
        const invoices = bookings
          .filter((b: { id: string | number }) => expectedIds.includes(String(b.id)))
          .map((b: { invoiceNo?: string }) => b.invoiceNo)
          .filter(Boolean)
          .join(", ");
        setPaymentSuccess(true);
        setReceiptInfo({ invoiceNo: invoices || "INV" });
        setActionSuccess(`Group payment successful. Receipts ${invoices || "are ready"}.`);
        setRenterBookings((prev) =>
          prev.map((b) =>
            expectedIds.includes(String(b.id))
              ? {
                  ...b,
                  payment_status: "paid",
                  status: b.status === "Approved" ? "Active" : b.status,
                }
              : b
          )
        );
        proceedTimer = window.setTimeout(() => {
          setActiveGroupPayment(null);
          router.push("/hire/dashboard");
        }, 1800);
      } catch {
        // Keep polling until the scan is received.
      }
    };

    const timer = window.setInterval(check, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(proceedTimer);
    };
  }, [activeGroupPayment, token, paymentSuccess, qrDataUrl, router]);

  const handleReturnEquipment = async (booking: Booking, userRoleType: "renter" | "owner") => {
    if (!token) return;
    const promptMsg =
      userRoleType === "renter"
        ? `Are you sure you want to mark "${booking.equipment_title}" as returned?`
        : `Confirm receipt and check-in for returned equipment "${booking.equipment_title}"?`;

    if (booking.payment_status !== "paid") {
      setActionError("Payment is required before this equipment can be returned.");
      return;
    }

    if (!window.confirm(promptMsg)) return;

    setReturningId(booking.id);
    setActionError(null);
    setActionSuccess(null);

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    try {
      const res = await fetch(`${apiUrl}/api/bookings/${booking.id}/return`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });
      const data = await res.json();
      if (res.ok) {
        setActionSuccess(`✓ Rental for "${booking.equipment_title}" marked as Completed!`);
        setRenterBookings((prev) =>
          prev.map((b) => (b.id === booking.id ? { ...b, status: "Completed" } : b))
        );
        setOwnerBookings((prev) =>
          prev.map((b) => (b.id === booking.id ? { ...b, status: "Completed" } : b))
        );
        if (userRoleType === "renter") {
          setReviewBooking({ id: booking.id, title: booking.equipment_title });
        }
      } else {
        setActionError(data.error || "Failed to complete return.");
      }
    } catch {
      setActionError("Network error while communicating with server.");
    } finally {
      setReturningId(null);
    }
  };

  // Count pending incoming requests for owner
  const pendingOwnerCount = useMemo(() => {
    return ownerBookings.filter((b) => b.status === "Pending").length;
  }, [ownerBookings]);

  // Status badge styling
  const getStatusBadge = (status: string) => {
    switch (status) {
      case "Approved":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "Active":
        return "bg-blue-50 text-blue-700 border-blue-200";
      case "Completed":
        return "bg-slate-100 text-slate-700 border-slate-200";
      case "Cancelled":
        return "bg-red-50 text-red-700 border-red-200";
      case "Pending":
      default:
        return "bg-amber-50 text-amber-700 border-amber-200";
    }
  };

  const currentBookings = activeTab === "owner" ? ownerBookings : renterBookings;

  const bookingSections = useMemo(() => {
    const source = activeTab === "owner" ? ownerBookings : renterBookings;
    if (activeTab !== "renter") {
      return source.map((b) => ({ key: `single-${b.id}`, groupId: null as string | null, items: [b] }));
    }
    const sections: { key: string; groupId: string | null; items: Booking[] }[] = [];
    const indexByGroup = new Map<string, number>();
    for (const booking of source) {
      const groupId = booking.booking_group_id ? String(booking.booking_group_id) : null;
      if (!groupId) {
        sections.push({ key: `single-${booking.id}`, groupId: null, items: [booking] });
        continue;
      }
      const existing = indexByGroup.get(groupId);
      if (existing === undefined) {
        indexByGroup.set(groupId, sections.length);
        sections.push({ key: `group-${groupId}`, groupId, items: [booking] });
      } else {
        sections[existing].items.push(booking);
      }
    }
    return sections;
  }, [activeTab, ownerBookings, renterBookings]);

  return (
    <main className="min-h-screen bg-slate-50 pb-20">
      {/* Header */}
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
            <Link href="/equipment/create" className="btn-primary text-xs" title="List new machinery">
              + List Equipment
            </Link>
          </div>
        </nav>
      </header>

      {/* Main Container */}
      <div className="mx-auto max-w-4xl px-6 py-8">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900">Bookings & Requests</h1>
            <p className="mt-1 text-slate-600">
              {activeTab === "owner"
                ? "Review and manage rental requests on your listed equipment."
                : "Track your outgoing equipment rental requests."}
            </p>
          </div>
          <Link href="/equipment" className="btn-primary text-xs whitespace-nowrap self-start sm:self-auto">
            Browse Catalog
          </Link>
        </div>

        {/* Global Notices */}
        {actionSuccess && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
            ✓ {actionSuccess}
          </div>
        )}
        {actionError && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            ✕ {actionError}
          </div>
        )}

        {/* Not Logged In View */}
        {!token && !loading && (
          <div className="card mt-8 p-10 text-center">
            <p className="text-lg font-medium text-slate-700">Please log in to view your bookings</p>
            <p className="text-sm text-slate-500 mt-1">You need an active session to see booking requests.</p>
            <Link href="/login?redirect=/bookings" className="btn-primary mt-6 inline-block">
              Log In
            </Link>
          </div>
        )}

        {/* Tabs for switching between Owner and Renter views */}
        {token && !loading && (
          <div className="mt-8 mb-6">
            <AnimatedTabs
              activeTab={activeTab}
              onChange={(tab) => setActiveTab(tab)}
              tabs={[
                ...(isOwner
                  ? [
                      {
                        id: "owner" as const,
                        label: "Incoming Requests (My Equipment)",
                        badge: pendingOwnerCount,
                        icon: <Truck className="w-4 h-4" />,
                      },
                    ]
                  : []),
                ...(isRenter
                  ? [
                      {
                        id: "renter" as const,
                        label: "My Rentals (Booked by Me)",
                        badge: renterBookings.length,
                        icon: <ClipboardList className="w-4 h-4" />,
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="mt-8 space-y-4">
            {[1, 2, 3].map((n) => (
              <div key={n} className="card p-6 animate-pulse space-y-3">
                <div className="bg-gray-200 h-5 w-1/3 rounded" />
                <div className="bg-gray-200 h-4 w-1/4 rounded" />
                <div className="bg-gray-200 h-6 w-1/6 rounded" />
              </div>
            ))}
          </div>
        )}

        {/* Empty State */}
        {!loading && token && currentBookings.length === 0 && (
          <div className="card mt-4 p-12 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 text-slate-500 mb-4">
              {activeTab === "owner" ? <Truck className="w-8 h-8" /> : <ClipboardList className="w-8 h-8" />}
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              {activeTab === "owner" ? "No Incoming Requests" : "No Bookings Yet"}
            </h2>
            <p className="mt-2 text-slate-600 max-w-sm mx-auto">
              {activeTab === "owner"
                ? "You have not received any rental requests for your equipment yet. Make sure your listings are active and competitive!"
                : "You haven't requested any equipment rentals yet. Browse our verified machinery to get started!"}
            </p>
            <div className="mt-6 flex justify-center gap-3">
              {activeTab === "owner" ? (
                <Link href="/equipment/create" className="btn-primary inline-block">
                  Add Equipment Listing
                </Link>
              ) : (
                <Link href="/equipment" className="btn-primary inline-block">
                  Explore Equipment Catalog
                </Link>
              )}
            </div>
          </div>
        )}

        {/* Bookings List */}
        {!loading && token && currentBookings.length > 0 && (
          <div className="space-y-4">
            {bookingSections.map((section) => {
              const isMulti = Boolean(section.groupId) && section.items.length > 1;
              const payableItems = section.items.filter(
                (item) => (item.status === "Approved" || item.status === "Active") && item.payment_status !== "paid"
              );
              const payableTotal = payableItems.reduce((sum, item) => sum + (Number(item.total_price) || 0), 0);
              const groupTotal = section.items.reduce((sum, item) => sum + (Number(item.total_price) || 0), 0);

              return (
              <div key={section.key} className={isMulti ? "space-y-3 rounded-2xl border border-brand-200 bg-brand-50/40 p-3" : ""}>
                {isMulti && section.groupId && (
                  <div className="rounded-xl border border-brand-200 bg-white px-4 py-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="text-sm font-bold text-slate-900">Multi-Vehicle Order</p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {section.items.length} vehicles · combined रु{groupTotal.toLocaleString()}
                        </p>
                      </div>
                      {payableItems.length >= 2 && (
                        <MagneticButton
                          onClick={() => handleOpenGroupPayment(section.groupId as string)}
                          className="btn-primary text-xs py-2 px-4 whitespace-nowrap bg-indigo-700 hover:bg-indigo-800 text-white rounded-xl flex items-center gap-1.5"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Pay All Approved (रु{payableTotal.toLocaleString()})</span>
                        </MagneticButton>
                      )}
                    </div>
                    <ul className="mt-3 space-y-1 text-xs text-slate-600">
                      {section.items.map((item) => (
                        <li key={item.id} className="flex items-start gap-1.5">
                          <MapPin className="w-3 h-3 mt-0.5 text-slate-400 shrink-0" />
                          <span>
                            <span className="font-semibold text-slate-800">{item.equipment_title}:</span>{" "}
                            {item.deployment_location || "Delivery address pending"}
                            {item.delivery_distance_km != null && item.delivery_distance_km !== ""
                              ? ` · ${Number(item.delivery_distance_km)} km`
                              : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
            {section.items.map((b) => (
              <div
                key={b.id}
                className="card p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 hover:shadow-md transition"
              >
                <div className="flex gap-4 items-start">
                  {b.image_url ? (
                    <img
                      src={b.image_url}
                      alt={b.equipment_title}
                      className="h-24 w-24 rounded-xl object-cover border border-slate-100 flex-shrink-0"
                    />
                  ) : (
                    <div className="h-24 w-24 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 flex-shrink-0">
                      <Truck className="w-8 h-8" />
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-lg text-slate-900">{b.equipment_title}</h3>
                      <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getStatusBadge(b.status)}`}>
                        {b.status}
                      </span>
                      {b.payment_status === "paid" ? (
                        <span className="rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-xs font-semibold">
                          Paid ✓
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5 text-xs font-medium">
                          Unpaid
                        </span>
                      )}
                    </div>

                    {/* Participant Info */}
                    <div className="text-xs text-slate-500">
                      {activeTab === "owner" ? (
                        <div className="flex flex-wrap items-center gap-2 text-slate-700">
                          <span className="font-semibold">Renter:</span>
                          <span>{b.renter_name || "Renter User"}</span>
                          {b.renter_phone && (
                            <span className="flex items-center gap-1">
                              • <Phone className="w-3 h-3 text-slate-400" /> {b.renter_phone}
                            </span>
                          )}
                          {b.renter_email && (
                            <span className="flex items-center gap-1">
                              • <Mail className="w-3 h-3 text-slate-400" /> {b.renter_email}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {b.location && (
                            <span className="flex items-center gap-1">
                              <MapPin className="w-3 h-3 text-slate-400" /> {b.location} •
                            </span>
                          )}
                          {b.owner_name && <span>Owner: {b.owner_name}</span>}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 pt-1">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <span>
                        {String(b.start_date).slice(0, 10)} to {String(b.end_date).slice(0, 10)}
                      </span>
                    </div>

                    {activeTab === "renter" && (b.deployment_location || b.delivery_distance_km != null) && (
                      <p className="text-xs text-slate-600 flex items-start gap-1.5 pt-1">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                        <span>
                          Delivery: {b.deployment_location || "Address on file"}
                          {b.delivery_distance_km != null && b.delivery_distance_km !== ""
                            ? ` · ${Number(b.delivery_distance_km)} km`
                            : ""}
                        </span>
                      </p>
                    )}

                    <p className="text-base font-bold text-slate-900 pt-1">
                      Total: <span className="text-brand-700">रु{Number(b.total_price).toLocaleString()}</span>
                    </p>
                  </div>
                </div>

                {/* Actions Section */}
                <div className="flex flex-row md:flex-col items-center md:items-end justify-between md:justify-center gap-2 pt-4 md:pt-0 border-t md:border-t-0 border-slate-100">
                  {/* OWNER ACTION BUTTONS */}
                  {activeTab === "owner" && (
                    <>
                      {b.status === "Pending" ? (
                        <div className="flex gap-2">
                          <MagneticButton
                            onClick={() => handleUpdateStatus(b.id, "Approved")}
                            disabled={updatingId === b.id}
                            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                          >
                            {updatingId === b.id ? "Processing..." : "✓ Approve"}
                          </MagneticButton>
                          <MagneticButton
                            onClick={() => handleUpdateStatus(b.id, "Cancelled")}
                            disabled={updatingId === b.id}
                            className="rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                          >
                            ✕ Reject
                          </MagneticButton>
                        </div>
                      ) : b.status === "Approved" || b.status === "Active" ? (
                        <div className="flex flex-col items-end gap-2">
                          <div className="text-right">
                            <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                              {b.status}
                            </span>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {b.payment_status === "paid" ? "Payment received" : "Awaiting renter payment"}
                            </p>
                          </div>
                          {b.payment_status === "paid" ? (
                            <MagneticButton
                              onClick={() => handleReturnEquipment(b, "owner")}
                              disabled={returningId === b.id}
                              className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 flex items-center gap-1 shadow-sm"
                            >
                              <RotateCcw className="w-3 h-3 text-emerald-600" />
                              <span>{returningId === b.id ? "Checking in..." : "Acknowledge Return Received"}</span>
                            </MagneticButton>
                          ) : (
                            <p className="text-[11px] text-amber-700 font-medium">Return unlocks after payment</p>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500 font-medium">{b.status}</span>
                      )}
                    </>
                  )}

                  {/* RENTER ACTION BUTTONS */}
                  {activeTab === "renter" && (
                    <>
                      {(b.status === "Approved" || b.status === "Active") && b.payment_status !== "paid" && (
                        <MagneticButton
                          onClick={() => handleOpenPayment(b)}
                          className="btn-primary text-xs py-2 px-4 whitespace-nowrap bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl flex items-center gap-1.5"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Pay with QR</span>
                        </MagneticButton>
                      )}

                      {b.payment_status === "paid" && (
                        <div className="text-right">
                          <span className="text-xs text-emerald-600 font-semibold">Payment Completed</span>
                          <Link href="/hire/dashboard" className="block text-[11px] text-brand-700 mt-1">View / download receipt</Link>
                        </div>
                      )}

                      {(b.status === "Approved" || b.status === "Active") && b.payment_status === "paid" && (
                        <MagneticButton
                          onClick={() => handleReturnEquipment(b, "renter")}
                          disabled={returningId === b.id}
                          className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs px-3.5 py-1.5 font-semibold flex items-center gap-1.5 shadow-sm mt-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{returningId === b.id ? "Returning..." : "Return Equipment"}</span>
                        </MagneticButton>
                      )}

                      {b.status === "Completed" && (
                        <div className="flex items-center gap-1 text-xs text-slate-500 font-medium">
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Returned & Completed</span>
                        </div>
                      )}

                      {b.status === "Pending" && (
                        <span className="text-xs text-amber-600 font-medium">Awaiting Owner Approval</span>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* QR Payment Modal */}
      {(activePaymentBooking || activeGroupPayment) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm animate-fade-in">
          <div className="card w-full max-w-md p-6 bg-white relative">
            <button
              onClick={() => {
                setActivePaymentBooking(null);
                setActiveGroupPayment(null);
              }}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 font-bold text-lg"
            >
              ✕
            </button>

            <h3 className="text-xl font-bold text-slate-900">Scan QR to Pay</h3>
            <p className="text-xs text-slate-500 mt-1">
              {activeGroupPayment
                ? `Multi-vehicle order · ${activeGroupPayment.count || "approved"} vehicle(s)`
                : `Rental for ${activePaymentBooking?.equipment_title}`}
            </p>

            <div className="my-6 flex flex-col items-center justify-center">
              {loadingQr ? (
                <div className="h-56 w-56 flex flex-col items-center justify-center bg-slate-50 rounded-2xl border border-slate-200">
                  <span className="h-8 w-8 animate-spin rounded-full border-2 border-brand-700 border-t-transparent" />
                  <p className="text-xs text-slate-500 mt-3">Generating secure QR code...</p>
                </div>
              ) : qrDataUrl ? (
                <div className="flex flex-col items-center">
                  <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-sm">
                    <img src={qrDataUrl} alt="Payment QR Code" className="h-56 w-56 object-contain" />
                  </div>
                  <p className="mt-3 text-2xl font-black text-brand-700">
                    रु{Number(activeGroupPayment ? activeGroupPayment.amount : activePaymentBooking?.total_price || 0).toLocaleString()}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 text-center max-w-xs">
                    Scan this code with your phone camera on the same Wi-Fi network. Payment is recorded as soon as the link opens.
                  </p>
                  {paymentUrl && (
                    <div className="mt-2.5 w-full rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-center">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Scan Target URL
                      </p>
                      <p className="text-[11px] font-mono text-slate-700 break-all mt-0.5">{paymentUrl}</p>
                      <button
                        type="button"
                        onClick={() => setShowIpEditor((prev) => !prev)}
                        className="mt-1 text-[11px] font-semibold text-brand-700 hover:underline"
                      >
                        {showIpEditor ? "Hide IP settings" : "Change device IP"}
                      </button>
                    </div>
                  )}
                  {(showIpEditor || qrIsLocalhost) && (
                    <div className="mt-2.5 w-full rounded-xl border border-amber-200 bg-amber-50 p-3 text-left space-y-2">
                      <p className="text-[11px] text-amber-900 font-medium">
                        {qrIsLocalhost
                          ? "QR is using localhost. Enter this computer's LAN IPv4 address (e.g. 192.168.1.76) so your phone can connect:"
                          : "Override the device LAN IP used in the QR code (leave blank to auto-detect):"}
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={customLanIp}
                          onChange={(e) => setCustomLanIp(e.target.value)}
                          placeholder="e.g. 192.168.1.76"
                          className="input py-1.5 px-2.5 text-xs flex-1 bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const cleaned = customLanIp.trim();
                            if (cleaned) {
                              localStorage.setItem("equipshare_lan_ip", cleaned);
                            } else {
                              localStorage.removeItem("equipshare_lan_ip");
                            }
                            setShowIpEditor(false);
                            if (activeGroupPayment) {
                              handleOpenGroupPayment(activeGroupPayment.groupId, cleaned);
                            } else if (activePaymentBooking) {
                              handleOpenPayment(activePaymentBooking, cleaned);
                            }
                          }}
                          className="rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-900 transition whitespace-nowrap"
                        >
                          Update QR
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center p-6 text-red-600 text-sm">
                  {paymentError || "Failed to load QR code."}
                </div>
              )}
            </div>

            {paymentSuccess ? (
              <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-center text-xs text-emerald-800 space-y-1">
                <p className="font-bold text-sm text-emerald-700">Payment successful</p>
                <p>
                  Receipt <strong>#{receiptInfo?.invoiceNo || "INV"}</strong> is ready. Continuing to your dashboard.
                </p>
              </div>
            ) : qrDataUrl ? (
              <p className="mb-4 text-center text-xs font-medium text-slate-600">
                Waiting for a scan…
              </p>
            ) : null}

            <button
              type="button"
              onClick={() => {
                setActivePaymentBooking(null);
                setActiveGroupPayment(null);
              }}
              className="w-full text-center text-xs text-slate-500 hover:text-slate-800 py-1"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <ReviewModal
        isOpen={Boolean(reviewBooking)}
        onClose={() => setReviewBooking(null)}
        bookingId={reviewBooking?.id || null}
        equipmentTitle={reviewBooking?.title}
      />
    </main>
  );
}
